import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge, Button, Card, ConfirmDialog, Field, IconButton, Modal, PageHeader, Tabs, useToast } from '../components/ui/primitives'
import { Icon } from '../components/ui/Icon'
import { useStore } from '../lib/store'
import { relative } from '../lib/format'
import { useGuardedAction } from '../components/ui/PermissionGate'
import { ApprovalButtons } from '../components/ApprovalButtons'
import { useT } from '../lib/i18n'
import { feature } from 'topojson-client'
import world from 'world-atlas/countries-110m.json'
import type { FeatureCollection, Geometry } from 'geojson'
import {
  BASEMAP_EVENT, BASEMAP_REVISION_KEY, loadBasemaps, removeBasemap,
  saveBasemap, type StoredBasemap,
} from '../lib/basemap'
import {
  RASTER_EVENT, RASTER_REVISION_KEY, countRegionTiles, downloadPairedRegion, validateRegion,
  listLayers, importMbtiles, saveTemporaryRaster, removeLayer, exportRasterPackage, RasterStorageError, TILE_BUDGET_LIMIT,
  type RasterLayer,
} from '../lib/rasterLayers'
import { downloadBlob } from '../lib/dataExchange'
import { createRecordSnapshot } from '../lib/recordSnapshot'
import { listBrowserMirrors, readBrowserMirror } from '../lib/browserMirror'
import { useManagedLayers } from '../components/map/useManagedLayers'
import { LayerRowControls } from '../components/map/LayerRowControls'
import { clearSelectedLayer } from '../lib/layerSelection'
import { readShapefileZip } from '../lib/shapefileImport'
import { LayerImageryControls, LayerImageryLegend } from '../components/map/LayerImageryControls'

/* ------------------------------- Offline maps ------------------------------ */

const formatBytes = (bytes: number) =>
  bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GiB`
    : bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MiB` : `${Math.max(0, Math.round(bytes / 1024))} KiB`

/**
 * Offline maps — a real, working manager.
 *
 * The built-in world map ships inside the app (vector data, no network).
 * The user can also import any WGS84 GeoJSON / TopoJSON basemap of their
 * choice; it is stored on this device and swapped into the interactive map.
 */
export function OfflineMaps() {
  const t = useT()
  const toast = useToast()
  const guard = useGuardedAction()
  const managed = useManagedLayers()
  const fileRef = useRef<HTMLInputElement>(null)
  const [basemaps, setBasemaps] = useState<StoredBasemap[]>([])
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<StoredBasemap | null>(null)
  const rasterFileRef = useRef<HTMLInputElement>(null)
  const rasterDirectRef = useRef<HTMLInputElement>(null)
  const [rasterLayers, setRasterLayers] = useState<RasterLayer[]>([])
  const [rasterBusy, setRasterBusy] = useState(false)
  const [saveFailure, setSaveFailure] = useState<{ file?: File; layerId?: string; reason: string } | null>(null)
  const [removingRaster, setRemovingRaster] = useState<RasterLayer | null>(null)
  const [downloadOpen, setDownloadOpen] = useState(false)
  const [dl, setDl] = useState({ name: '', preset: 'custom', west: '34.268009', south: '29.497084', east: '35.900936', north: '33.364033', zMin: 0, zMax: 6, satelliteUrl: '', terrainUrl: '', satelliteAttribution: '', terrainAttribution: '', averageTileKiB: '', rightsConfirmed: false })
  const [downloading, setDownloading] = useState<{ done: number; total: number } | null>(null)
  const [storageEstimate, setStorageEstimate] = useState<{ usage: number; quota: number } | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const refreshStorage = useCallback(() => {
    if (!navigator.storage?.estimate) { setStorageEstimate(null); return }
    void navigator.storage.estimate().then(({ usage, quota }) => {
      if (typeof usage === 'number' && typeof quota === 'number') setStorageEstimate({ usage, quota })
      else setStorageEstimate(null)
    }).catch(() => setStorageEstimate(null))
  }, [])
  useEffect(() => {
    refreshStorage()
    const onStorage = (event: StorageEvent) => {
      if (event.key === BASEMAP_REVISION_KEY) window.dispatchEvent(new Event(BASEMAP_EVENT))
      if (event.key === RASTER_REVISION_KEY) window.dispatchEvent(new Event(RASTER_EVENT))
    }
    window.addEventListener(BASEMAP_EVENT, refreshStorage)
    window.addEventListener(RASTER_EVENT, refreshStorage)
    window.addEventListener('storage', onStorage)
    return () => { window.removeEventListener(BASEMAP_EVENT, refreshStorage); window.removeEventListener(RASTER_EVENT, refreshStorage); window.removeEventListener('storage', onStorage) }
  }, [refreshStorage])

  const reload = useCallback(() => {
    void loadBasemaps().then(setBasemaps).catch(() => setBasemaps([]))
  }, [])

  useEffect(() => {
    const onStorage = (event: StorageEvent) => { if (event.key === BASEMAP_REVISION_KEY || event.key === null) reload() }
    reload()
    window.addEventListener(BASEMAP_EVENT, reload)
    window.addEventListener('storage', onStorage)
    return () => { window.removeEventListener(BASEMAP_EVENT, reload); window.removeEventListener('storage', onStorage) }
  }, [reload])

  useEffect(() => {
    let alive = true
    let request = 0
    const sync = () => {
      const sequence = ++request
      void listLayers().then((l) => { if (alive && sequence === request) setRasterLayers(l) }).catch(() => { /* keep the last known list */ })
    }
    const onStorage = (event: StorageEvent) => { if (event.key === RASTER_REVISION_KEY || event.key === null) sync() }
    sync()
    window.addEventListener(RASTER_EVENT, sync)
    window.addEventListener('storage', onStorage)
    return () => {
      alive = false
      window.removeEventListener(RASTER_EVENT, sync)
      window.removeEventListener('storage', onStorage)
    }
  }, [])


  const importMap = async (file: File) => {
    setBusy(true)
    try {
      const text = /\.zip$/i.test(file.name) ? JSON.stringify(await readShapefileZip(file)) : await file.text()
      await saveBasemap(file.name.replace(/\.[^.]+$/, ''), text, file)
      toast(t('overlays.importChoose', 'Map saved. Choose its view and use it to display it.'))
    } catch (error) {
      toast(error instanceof Error ? error.message : t('maps.importFailed', 'The map could not be read'), 'error')
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const downloadBundled = () => {
    void (async () => {
      const topo = world as unknown as { objects: { countries: { type: string } } }
      const fc = feature(topo as never, topo.objects.countries as never) as unknown as FeatureCollection<Geometry>
      const blob = new Blob([JSON.stringify(fc)], { type: 'application/geo+json' })
      downloadBlob(blob, 'geocorp-world-basemap.geojson')
      toast(t('maps.bundledDownloaded', 'Built-in map downloaded as GeoJSON'))
    })()
  }

  const importRaster = async (file: File, direct = false) => {
    if (!/\.mbtiles$/i.test(file.name) && !/sqlite/i.test(file.type)) {
      toast(t('raster.unsupportedType', 'Use an MBTiles archive (.mbtiles)'), 'error')
      return
    }
    setRasterBusy(true)
    try {
      await importMbtiles(file, { temporary: direct })
      toast(direct ? t('raster.directOpened', 'Map opened directly for this session. Reopen it after reloading.') : t('overlays.importChoose', 'Map saved. Choose its view and use it to display it.'))
    } catch (error) {
      if (error instanceof RasterStorageError) setSaveFailure({ file, reason: error.message })
      else toast(error instanceof Error ? error.message : t('raster.importFailed', 'The MBTiles archive could not be read'), 'error')
    } finally {
      setRasterBusy(false)
      if (rasterFileRef.current) rasterFileRef.current.value = ''
      if (rasterDirectRef.current) rasterDirectRef.current.value = ''
    }
  }

  const saveTemporary = async (layerId: string) => {
    setRasterBusy(true)
    try {
      const classificationSaved = await saveTemporaryRaster(layerId)
      toast(t('raster.savedExisting', 'Map saved on this device.'))
      if (!classificationSaved) toast(t('raster.classificationSessionOnly', 'Classification is available only in this session because browser preferences could not be saved.'), 'warning')
    } catch (error) {
      if (error instanceof RasterStorageError) setSaveFailure({ layerId, reason: error.message })
      else toast(error instanceof Error ? error.message : t('raster.importFailed', 'The MBTiles archive could not be read'), 'error')
    } finally { setRasterBusy(false) }
  }

  const cancelDownload = () => {
    abortRef.current?.abort()
  }

  // Coordinates are decimal WGS84. A world download covers the Web Mercator
  // extent, not the polar regions; custom boxes cannot cross the antimeridian.
  const bounds: [number, number, number, number] = dl.preset === 'world'
    ? [-180, -85.05112878, 180, 85.05112878]
    : [dl.west, dl.south, dl.east, dl.north].map((value) => value.trim() === '' ? NaN : Number(value)) as [number, number, number, number]
  const validBounds = validateRegion(bounds, dl.zMin, dl.zMax)
  const estimate = validBounds ? countRegionTiles({ bounds, zMin: dl.zMin, zMax: dl.zMax }) * 2 : 0

  const startDownload = async () => {
    if (!validBounds || estimate > TILE_BUDGET_LIMIT || estimate === 0 || !dl.rightsConfirmed) return
    const controller = new AbortController()
    abortRef.current = controller
    setDownloading({ done: 0, total: estimate })
    try {
      await downloadPairedRegion({
        name: dl.name.trim() || t('raster.pair.defaultName', 'Offline area'), bounds,
        zMin: dl.zMin, zMax: dl.zMax, satelliteUrl: dl.satelliteUrl.trim(), terrainUrl: dl.terrainUrl.trim(),
        satelliteAttribution: dl.satelliteAttribution.trim(), terrainAttribution: dl.terrainAttribution.trim(),
        rightsConfirmed: dl.rightsConfirmed,
      }, (done, total) => setDownloading({ done, total }), controller.signal)
      toast(t('raster.downloadComplete', '{n} tiles saved for offline use').replace('{n}', String(estimate)))
      setDownloadOpen(false)
      // Tokens in templates stay only in the form while it is open.
      setDl((value) => ({ ...value, satelliteUrl: '', terrainUrl: '', rightsConfirmed: false }))
    } catch (error) {
      toast(error instanceof Error ? error.message : t('raster.downloadFailed', 'Download failed'), 'error')
    } finally {
      setDownloading(null)
      abortRef.current = null
    }
  }

  const exportRaster = async (layer: RasterLayer) => {
    try {
      const blob = await exportRasterPackage(layer)
      const name = (layer.name.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '') || 'offline-map') + '.mbtiles'
      downloadBlob(blob, name)
    } catch {
      toast(t('raster.pair.exportFailed', 'Could not export the map package'), 'error')
    }
  }

  return (
    <main className="page">
      <PageHeader
        eyebrow={t('nav.build')}
        title={t('nav.offlineMaps')}
        description={t('maps.descriptionReal', 'The built-in vector map works fully offline. Import any GeoJSON / TopoJSON basemap to swap it in — stored on this device, active immediately.')}
        actions={
          <>
            <Button variant="secondary" icon="download" onClick={downloadBundled}>{t('maps.downloadBundled', 'Download built-in map')}</Button>
            <Button variant="primary" icon="upload" loading={busy} onClick={() => guard('maps.import', () => fileRef.current?.click())}>
              {t('maps.importMap', 'Import map…')}
            </Button>
            <input
              ref={fileRef}
              type="file"
              hidden
              accept=".geojson,.topojson,.json,.kml,.gpx,.zip,application/zip,application/geo+json,application/json,application/vnd.google-earth.kml+xml,application/gpx+xml"
              aria-label={t('maps.importMap', 'Import map…')}
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void importMap(file)
              }}
            />
          </>
        }
      />

      <div className="grid-dash-3">
        <Card title={t('maps.howItWorks', 'How it works')}>
          <ul className="t-xs t-muted" style={{ lineHeight: 1.7, paddingInlineStart: '1.1em', display: 'grid', gap: 4 }}>
            <li>{t('maps.how1', 'The built-in map is bundled with the app — no download, works with no connection.')}</li>
            <li>{t('maps.how2', 'Import any GeoJSON / TopoJSON file (countries, regions, administrative boundaries).')}</li>
            <li>{t('maps.how3', 'Imported maps stay on this device and can be activated or removed at any time.')}</li>
          </ul>
        </Card>
      </div>

      <Card title={t('maps.formatsTitle', 'Map formats and importing')}>
        <div className="stack-2 t-xs t-muted" style={{ lineHeight: 1.65 }}>
          <p>{t('maps.formatsVectorShp', 'Import GeoJSON, TopoJSON, KML, GPX or one zipped WGS84 shapefile with matching SHP, DBF and PRJ files. Shapefile ZIPs are limited to 64 MiB compressed and 128 MiB expanded and are read in memory. KML/GPX styles and extensions may be lost.')}</p>
          <p>{t('maps.formatsRaster', 'Import MBTiles accepts raster MBTiles containing 256-pixel JPEG, PNG or WebP tiles in Web Mercator; vector MBTiles are not supported.')}</p>
          <p>{t('maps.formatsUnsupportedShp', 'GeoPackage, KMZ, geographic CSV, OSM PBF, GeoTIFF, georeferenced images, MVT and PMTiles cannot currently be imported as map layers. Convert suitable data to a supported format in GIS software first; keep your original and check the result and license.')}</p>
          <p>{t('maps.formatsLimits', 'Map imports have no fixed application size limit. Raster MBTiles are read in slices; vector files are loaded into memory. Browser memory, storage quota and device capacity remain finite, so large imports may fail or take a long time. Imports cannot be resumed. The separate downloader is limited to 1,500 tiles and 120 MiB of tile data.')}</p>
          <p>{t('overlays.viewHelp', 'Choose Satellite or Terrain for each layer, then use the toggle to enable it. The viewer shows only enabled layers assigned to its selected view.')}</p>
        </div>
      </Card>

      <Card title={t('maps.myMaps', 'My maps')} flush>
        {basemaps.length === 0 ? (
          <div style={{ padding: 'var(--sp-6) var(--sp-5)' }}>
            <div className="stack-2" style={{ alignItems: 'flex-start' }}>
              <Icon name="map" size={20} style={{ color: 'var(--fg-subtle)' }} />
              <p className="t-sm" style={{ fontWeight: 600 }}>{t('maps.noneYet', 'No custom maps yet')}</p>
              <p className="t-xs t-muted" style={{ maxWidth: 520, lineHeight: 1.65 }}>
                {t('maps.noneYetText', 'Download open data such as Natural Earth (naturalearthdata.com) or an OpenStreetMap extract (geofabrik.de), then import the .geojson / .json file here. It becomes your basemap immediately — markers and the scale bar stay aligned because both are fitted to the same extent.')}
              </p>
            </div>
          </div>
        ) : (
          <div>
            {basemaps.map((b) => {
              const active = managed.views.layers[`vector:${b.id}`]?.enabled ?? false
              const stack = managed.layout.items.find((item) => item.key === `vector:${b.id}`)
              const overlay = managed.vector.overlays.find((item) => item.id === b.id)
              return (
                <div key={b.id} className="basemap-row" data-layer-kind="vector" data-layer-id={b.id}>
                  <span className="basemap-row__icon"><Icon name="map" size={18} /></span>
                  <div className="basemap-row__meta">
                    <div className="t-sm" style={{ fontWeight: 620 }}>{b.name} {active && <Badge tone="success" dot>{t('maps.active', 'active')}</Badge>}</div>
                    <div className="t-2xs t-subtle">
                      {b.features.toLocaleString()} {t('maps.featuresLower', 'features')} · {formatBytes(b.size)} · {new Date(b.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                  <div className="basemap-row__actions">
                    {b.original && <Button size="sm" variant="ghost" icon="download" onClick={() => guard('maps.download', () => downloadBlob(b.original!, b.originalName || 'map'))}>{t('maps.exportOriginal', 'Export original')}</Button>}
                    <LayerRowControls name={b.name} enabled={managed.views.layers[`vector:${b.id}`]?.enabled ?? false} ready={Boolean(stack && overlay)}
                      onToggle={() => { const enabled = !managed.views.layers[`vector:${b.id}`]?.enabled; managed.views.setLayer(`vector:${b.id}`, { enabled }); if (enabled) { managed.vector.update(b.id, { visible: true, ...(overlay?.opacity === 0 ? { opacity: 1 } : {}) }); managed.selectLayer('vector', b.id) } else clearSelectedLayer('vector', b.id) }} />
                    <LayerImageryControls name={b.name} view={managed.views.layers[`vector:${b.id}`]?.view ?? null} onSelect={(view) => managed.views.setLayer(`vector:${b.id}`, { view })} />
                    <Button size="sm" variant="ghost" icon="trash" aria-label={`${t('overlays.delete', 'Delete layer')} — ${b.name}`} onClick={() => guard('maps.delete', () => setRemoving(b))}>
                      {t('action.remove')}
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Card>

      <Card title={t('imagery.legendTitle', 'Imagery key')}><LayerImageryLegend showTitle={false} /></Card>
      <p className="t-xs t-muted">{t('overlays.assignmentHelp', 'Assign each layer to Satellite or Terrain. Assignment does not convert imagery or enable the layer. The viewer displays only enabled layers in the selected view.')}</p>

      <Card
        title={t('raster.title', 'Raster layers — satellite & terrain')}
        actions={
          <>
            <Button size="sm" variant="secondary" icon="download" onClick={() => guard('maps.download', () => setDownloadOpen(true))}>{t('raster.downloadRegion', 'Download region…')}</Button>
            <Button size="sm" variant="secondary" icon="file" disabled={rasterBusy} onClick={() => guard('maps.import', () => rasterDirectRef.current?.click())}>{t('raster.directOpen', 'Open MBTiles without copying…')}</Button>
            <Button size="sm" variant="primary" icon="upload" loading={rasterBusy} onClick={() => guard('maps.import', () => rasterFileRef.current?.click())}>{t('raster.import', 'Import MBTiles…')}</Button>
          </>
        }
        flush
      >
        {rasterLayers.map((l) => {
          const active = managed.views.layers[`raster:${l.id}`]?.enabled ?? false
          const stack = managed.layout.items.find((item) => item.key === `raster:${l.id}`)
          const overlay = managed.raster.overlays.find((item) => item.layer.id === l.id)
          return (
            <div key={l.id} className="basemap-row" data-layer-kind="raster" data-layer-id={l.id}>
              <span className="basemap-row__icon"><Icon name={l.kind === 'terrain' ? 'layers' : 'image'} size={18} /></span>
              <div className="basemap-row__meta">
                <div className="t-sm" style={{ fontWeight: 620 }}>
                  {l.name}{' '}
                  {active && <Badge tone="success" dot>{t('maps.active', 'active')}</Badge>}{' '}
                  {l.builtin && <Badge tone="info">{t('raster.bundled', 'Bundled demo')}</Badge>}
                  {l.source === 'sidecar' && <Badge tone="warning">{t('raster.sidecar', 'Local sidecar · read-only')}</Badge>}
                  {l.temporary && <Badge tone="warning">{t('raster.temporaryBadge', 'Temporary — lost on reload')}</Badge>}
                </div>
                <div className="t-2xs t-subtle">
                  {t('raster.kind.' + l.kind, l.kind)} · z{l.minZoom}–{l.maxZoom}
                  {l.tileCount ? <> · {l.tileCount.toLocaleString()} {t('raster.tilesLower', 'tiles')}</> : null}
                  {' · '}{formatBytes(l.size)}
                </div>
                <div className="t-2xs t-subtle" style={{ marginTop: 2 }}>{l.attribution}</div>
              </div>
              <div className="basemap-row__actions">
                <LayerRowControls name={l.name} enabled={managed.views.layers[`raster:${l.id}`]?.enabled ?? false} ready={Boolean(stack && overlay)}
                  onToggle={() => { const enabled = !managed.views.layers[`raster:${l.id}`]?.enabled; managed.views.setLayer(`raster:${l.id}`, { enabled }); if (enabled) { managed.raster.update(l.id, { visible: true, opacity: 1 }); managed.selectLayer('raster', l.id) } else clearSelectedLayer('raster', l.id) }} />
                <LayerImageryControls name={l.name} view={managed.views.layers[`raster:${l.id}`]?.view ?? null} onSelect={(view) => managed.views.setLayer(`raster:${l.id}`, { view })} />
                {l.temporary && <Button size="sm" variant="secondary" disabled={rasterBusy} onClick={() => guard('maps.import', () => void saveTemporary(l.id))}>{t('raster.saveTemporary', 'Save map')}</Button>}
                {!l.builtin && l.source !== 'sidecar' && <Button size="sm" variant="ghost" icon="download" onClick={() => guard('maps.download', () => void exportRaster(l))}>{t('raster.pair.export', 'Export package')}</Button>}
                {l.source !== 'sidecar' && <Button size="sm" variant="ghost" icon="trash" aria-label={`${t('overlays.delete', 'Delete layer')} — ${l.name}`} onClick={() => guard('maps.delete', () => setRemovingRaster(l))}>{t('action.remove')}</Button>}
              </div>
            </div>
          )
        })}
        <p className="t-2xs t-subtle" style={{ padding: 'var(--sp-3) var(--sp-4)', borderTop: '1px solid var(--line-subtle)', margin: 0, lineHeight: 1.6 }}>
          {t('overlays.viewHelp', 'Choose Satellite or Terrain for each layer, then use the toggle to enable it. The viewer shows only enabled layers assigned to its selected view.')}<br />
          {t('raster.note', 'Raster layers use Web Mercator (EPSG:3857). Bundled demos include Europe and low-resolution satellite and relief overviews near Tel Aviv and Eilat. Import a licensed MBTiles pack for more detail.')}
        </p>
        <p className="t-2xs t-subtle" style={{ padding: '0 var(--sp-4)' }}>{t('raster.directHint', 'Direct access reads the selected file without saving a copy in browser storage. It lasts until this page is reloaded; keep the original file in place. Access and performance depend on your browser and device.')}</p>
        <input ref={rasterDirectRef} type="file" hidden accept=".mbtiles,.sqlite,.db,application/x-sqlite3" aria-label={t('raster.directOpen', 'Open MBTiles without copying…')} onChange={(e) => { const file = e.target.files?.[0]; if (file) void importRaster(file, true) }} />
        <input
          ref={rasterFileRef}
          type="file"
          hidden
          accept=".mbtiles,.sqlite,.db,application/x-sqlite3"
          aria-label={t('raster.import', 'Import MBTiles…')}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void importRaster(file)
          }}
        />
      </Card>

      <Card title={t('maps.storageNoteTitle', 'Storage')} actions={<Button size="sm" variant="ghost" onClick={refreshStorage}>{t('maps.storageRefresh', 'Refresh')}</Button>}>
        <p className="t-xs t-muted" style={{ lineHeight: 1.65 }}>
          {t('maps.storageNote', 'Basemaps are stored on this device only (browser storage) and can be removed at any time. Nothing is uploaded anywhere.')}
        </p>
        {storageEstimate ? <p className="t-xs t-subtle">{t('maps.storageEstimate', 'Browser storage: {used} used of approximately {quota}; {remaining} estimated remaining.')
          .replace('{used}', formatBytes(storageEstimate.usage)).replace('{quota}', formatBytes(storageEstimate.quota)).replace('{remaining}', formatBytes(Math.max(0, storageEstimate.quota - storageEstimate.usage)))}</p>
          : <p className="t-xs t-subtle">{t('maps.storageUnavailable', 'Browser storage estimates are unavailable on this device.')}</p>}
        <p className="t-2xs t-subtle">{t('maps.storageCaveat', 'Estimates include all data for this site and may change; they are not a guarantee of free disk space or persistent storage.')}</p>
      </Card>

      {saveFailure && <ConfirmDialog open tone="primary"
        title={t('raster.storageUnavailableTitle', 'Map storage is unavailable')}
        body={<><p>{saveFailure.reason}</p><p>{t('raster.saveRetryBody', 'The map was not saved. Allow site storage, free device space, or open the app in a normal browser tab, then retry. Keep the original file. Browser storage is device-local and may be cleared by the browser or user.')}</p></>}
        confirmLabel={t('raster.saveRetryAction', 'Retry saving')}
        onCancel={() => setSaveFailure(null)}
        onConfirm={() => guard('maps.import', () => {
          const pending = saveFailure
          setSaveFailure(null)
          if (pending.file) void importRaster(pending.file)
          else if (pending.layerId) void saveTemporary(pending.layerId)
        })} />}

      {removing && (
        <ConfirmDialog
          open
          title={t('overlays.deleteConfirmTitle', 'Permanently delete this layer?')}
          body={t('maps.removeBody', '“{name}” will be deleted from this device. The built-in map stays available.').replace('{name}', removing.name)}
          confirmLabel={t('overlays.deleteConfirmAction', 'Delete permanently')}
          tone="danger"
          onConfirm={() => guard('maps.delete', () => {
            const id = removing.id
            setRemoving(null)
            void removeBasemap(id).then(() => { managed.forgetDeletedVector(id); toast(t('maps.removedMap', 'Map removed'), 'warning') })
              .catch(() => toast(t('raster.pair.removeFailed', 'Could not remove the map package'), 'error'))
          })}
          onCancel={() => setRemoving(null)}
        />
      )}
      {removingRaster && (
        <ConfirmDialog
          open
          title={removingRaster.temporary ? t('raster.directRemoveTitle', 'Remove this session layer?') : removingRaster.builtin ? t('overlays.removeBundledTitle', 'Remove bundled layer?') : t('overlays.deleteConfirmTitle', 'Permanently delete this layer?')}
          body={(removingRaster.temporary ? t('raster.directRemoveBody', '“{name}” will be removed from this session. The original file is not deleted.') : removingRaster.builtin ? t('overlays.removeBundledBody', '“{name}” will be removed from the layer list on this device. Its bundled file remains part of the app and may remain cached.') : removingRaster.packageId ? t('raster.pair.removeBody', '“{name}” and its paired view will be deleted from this device.') : t('raster.removeBody', '“{name}” will be deleted from this device. The bundled demos and the vector map stay available.')).replace('{name}', removingRaster.name)}
          confirmLabel={removingRaster.temporary || removingRaster.builtin ? t('action.remove', 'Remove') : t('overlays.deleteConfirmAction', 'Delete permanently')}
          tone="danger"
          onConfirm={() => guard('maps.delete', () => {
            const id = removingRaster.id
            setRemovingRaster(null)
            void removeLayer(id).then(() => { managed.forgetDeletedRaster(id); toast(t('raster.removed', 'Layer removed'), 'warning') })
              .catch(() => toast(t('raster.pair.removeFailed', 'Could not remove the map package'), 'error'))
          })}
          onCancel={() => setRemovingRaster(null)}
        />
      )}

      {downloadOpen && (
        <Modal
          open
          onClose={() => { if (!downloading) { setDownloadOpen(false); setDl((value) => ({ ...value, satelliteUrl: '', terrainUrl: '', rightsConfirmed: false })) } }}
          title={t('raster.pair.title', 'Download satellite and terrain')}
          footer={
            <>
              <Button variant="ghost" onClick={() => { if (downloading) cancelDownload(); else { setDownloadOpen(false); setDl((value) => ({ ...value, satelliteUrl: '', terrainUrl: '', rightsConfirmed: false })) } }}>
                {downloading ? t('raster.cancelDownload', 'Cancel download') : t('action.cancel')}
              </Button>
              <Button variant="primary" icon="download" loading={Boolean(downloading)} onClick={() => guard('maps.download', () => void startDownload())}
                disabled={!validBounds || estimate > TILE_BUDGET_LIMIT || estimate === 0 || !dl.rightsConfirmed || !dl.satelliteUrl.trim() || !dl.terrainUrl.trim() || !dl.satelliteAttribution.trim() || !dl.terrainAttribution.trim() || Boolean(downloading)}>
                {downloading ? t('raster.downloading', 'Downloading…') : t('raster.downloadStart', 'Download tiles')}
              </Button>
            </>
          }
        >
          <div className="stack-4">
            <p className="t-xs t-subtle" style={{ margin: 0, lineHeight: 1.6 }}>{t('raster.pair.providerNote', 'Use two provider-authorized HTTPS XYZ raster sources. Each must support offline bulk downloads, the chosen zooms and browser CORS. No provider is included by default; standard Google, OpenStreetMap and OpenTopoMap tile endpoints are blocked.')}</p>
            <Field label={t('raster.packName', 'Pack name')} htmlFor="dl-name">
              <input id="dl-name" className="input" value={dl.name} placeholder={t('raster.packNameHint', 'e.g. Client site survey — Q3')} onChange={(e) => setDl({ ...dl, name: e.target.value })} disabled={Boolean(downloading)} />
            </Field>
            <Field label={t('raster.pair.satelliteUrl', 'Satellite XYZ URL template')} htmlFor="dl-satellite-url">
              <input id="dl-satellite-url" type="url" autoComplete="off" className="input" value={dl.satelliteUrl} placeholder="https://…/{z}/{x}/{y}" onChange={(e) => setDl({ ...dl, satelliteUrl: e.target.value })} disabled={Boolean(downloading)} />
            </Field>
            <Field label={t('raster.pair.terrainUrl', 'Terrain XYZ URL template')} htmlFor="dl-terrain-url">
              <input id="dl-terrain-url" type="url" autoComplete="off" className="input" value={dl.terrainUrl} placeholder="https://…/{z}/{x}/{y}" onChange={(e) => setDl({ ...dl, terrainUrl: e.target.value })} disabled={Boolean(downloading)} />
            </Field>
            <p className="t-2xs t-subtle" style={{ margin: 0 }}>{t('raster.pair.secretNote', 'Templates may be visible to this device and provider; do not enter secret credentials. URLs are not saved in the package.')}</p>
            <div className="form-grid-2">
              <Field label={t('raster.pair.satelliteCredit', 'Satellite attribution')} htmlFor="dl-sat-credit">
                <input id="dl-sat-credit" className="input" value={dl.satelliteAttribution} onChange={(e) => setDl({ ...dl, satelliteAttribution: e.target.value })} disabled={Boolean(downloading)} />
              </Field>
              <Field label={t('raster.pair.terrainCredit', 'Terrain attribution')} htmlFor="dl-terrain-credit">
                <input id="dl-terrain-credit" className="input" value={dl.terrainAttribution} onChange={(e) => setDl({ ...dl, terrainAttribution: e.target.value })} disabled={Boolean(downloading)} />
              </Field>
            </div>
            <Field label={t('raster.region', 'Region')} htmlFor="dl-region">
              <select id="dl-region" className="select" value={dl.preset} onChange={(e) => setDl({ ...dl, preset: e.target.value })} disabled={Boolean(downloading)}>
                <option value="custom">{t('raster.custom', 'Custom bounds…')}</option>
                <option value="world">{t('raster.pair.world', 'Entire world (Web Mercator, excluding poles)')}</option>
              </select>
            </Field>
            {dl.preset === 'custom' && (
              <>
                <p className="t-2xs t-subtle" style={{ margin: 0 }}>{t('raster.pair.boundsHint', 'Decimal WGS84 coordinates. West must be less than east; antimeridian-crossing areas are not supported.')}</p>
                <div className="form-grid-2">
                  {(['west', 'south', 'east', 'north'] as const).map((k) => (
                    <Field key={k} label={t('raster.bound.' + k, k.charAt(0).toUpperCase() + k.slice(1))} htmlFor={`dl-${k}`}>
                      <input id={`dl-${k}`} type="number" step="any" className="input" value={dl[k]} onChange={(e) => setDl({ ...dl, [k]: e.target.value })} disabled={Boolean(downloading)} />
                    </Field>
                  ))}
                </div>
              </>
            )}
            <div className="form-grid-2">
              <Field label={t('raster.zMin', 'Min zoom')} htmlFor="dl-z0">
                <select id="dl-z0" className="select" value={dl.zMin} onChange={(e) => { const zMin = Number(e.target.value); setDl({ ...dl, zMin, zMax: Math.max(dl.zMax, zMin) }) }} disabled={Boolean(downloading)}>
                  {Array.from({ length: 19 }, (_, z) => <option key={z} value={z}>{z}</option>)}
                </select>
              </Field>
              <Field label={t('raster.zMax', 'Max zoom')} htmlFor="dl-z1">
                <select id="dl-z1" className="select" value={dl.zMax} onChange={(e) => setDl({ ...dl, zMax: Number(e.target.value) })} disabled={Boolean(downloading)}>
                  {Array.from({ length: 19 }, (_, z) => <option key={z} value={z} disabled={z < dl.zMin}>{z}</option>)}
                </select>
              </Field>
            </div>
            {!validBounds && <p role="alert" className="t-xs" style={{ margin: 0, color: 'var(--danger)' }}>{t('raster.pair.invalidBounds', 'Enter valid bounds and zoom levels within Web Mercator.')}</p>}
            <div className="row-between">
              <span className="t-xs t-subtle">{t('raster.pair.estimate', 'Combined satellite and terrain tiles')}</span>
              <span className="t-sm t-num" style={{ fontWeight: 620, color: estimate > TILE_BUDGET_LIMIT ? 'var(--danger)' : undefined }}>{estimate.toLocaleString()} / {TILE_BUDGET_LIMIT.toLocaleString()}</span>
            </div>
            <Field label={t('raster.pair.averageTile', 'Estimated average size per tile (KiB, optional)')} htmlFor="dl-average-tile">
              <input id="dl-average-tile" type="number" min="0" step="any" className="input" value={dl.averageTileKiB} onChange={(event) => setDl({ ...dl, averageTileKiB: event.target.value })} disabled={Boolean(downloading)} />
            </Field>
            {dl.averageTileKiB.trim() && Number.isFinite(Number(dl.averageTileKiB)) && Number(dl.averageTileKiB) > 0 && Number.isSafeInteger(Math.ceil(estimate * Number(dl.averageTileKiB) * 1024)) ? (
              <p className="t-xs t-subtle">{t('raster.pair.transferEstimate', 'Estimated image transfer: {size}. This excludes storage overhead and depends on your supplied average.').replace('{size}', formatBytes(estimate * Number(dl.averageTileKiB) * 1024))}</p>
            ) : null}
            <p className="t-2xs t-subtle" style={{ margin: 0, lineHeight: 1.6 }}>{t('raster.pair.limitNote', 'Limit: 1,500 tiles total and 120 MiB of tile data. JPEG, PNG or WebP 256-pixel XYZ tiles are stored byte-for-byte; source resolution and coverage determine detail. Large or worldwide high-zoom areas must be split.')}</p>
            <p className="t-2xs t-subtle" style={{ margin: 0 }}>{t('raster.pair.resumeNotice', 'Transient network errors are retried while this page stays open. Downloads cannot yet resume after closing or reloading the app.')}</p>
            <label className="t-xs" style={{ display: 'flex', alignItems: 'start', gap: 8 }}>
              <input type="checkbox" checked={dl.rightsConfirmed} onChange={(e) => setDl({ ...dl, rightsConfirmed: e.target.checked })} disabled={Boolean(downloading)} />
              <span>{t('raster.pair.rights', 'I confirm both providers permit this bulk download, offline storage, and my intended distribution, and I will provide the required attribution.')}</span>
            </label>
            {downloading && (
              <div className="stack-2" role="status">
                <div className="raster-progress"><span style={{ width: `${Math.round((downloading.done / Math.max(1, downloading.total)) * 100)}%` }} /></div>
                <span className="t-xs t-subtle">{downloading.done} / {downloading.total} {t('raster.tilesLower', 'tiles')} · {Math.round((downloading.done / Math.max(1, downloading.total)) * 100)}%</span>
              </div>
            )}
          </div>
        </Modal>
      )}

    </main>
  )
}

/* ---------------------------------- Backup -------------------------------- */
export function Backup() {
  const t = useT()
  const navigate = useNavigate()
  const guard = useGuardedAction()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [confirmSnapshot, setConfirmSnapshot] = useState(false)
  const [confirmMirror, setConfirmMirror] = useState(false)
  const [mirrorList, setMirrorList] = useState<Awaited<ReturnType<typeof listBrowserMirrors>>>([])
  const [mirrorSelection, setMirrorSelection] = useState(window.__GEOCORP_PROFILE_ID__ ?? '')
  const refreshMirrors = async () => {
    try { const copies = await listBrowserMirrors(); setMirrorList(copies); setMirrorSelection((current) => copies.some((copy) => copy.profileId === current) ? current : copies[0]?.profileId ?? '') }
    catch { toast(t('backup.mirrorFailed', 'Could not read the browser copy. No records were changed.'), 'error') }
  }
  useEffect(() => { if (window.__GEOCORP_PROFILE_MODE__) void refreshMirrors() }, [])
  const exportMirror = async () => {
    setBusy(true)
    try {
      if (!mirrorSelection) throw new Error('No browser copy selected')
      const mirror = await readBrowserMirror(mirrorSelection)
      const snapshot = { format: 'geocorp-local-record-snapshot', version: 1, createdAt: mirror.savedAt,
        entries: mirror.entries, excludes: ['Session tokens', 'IndexedDB and origin-private files, including imported maps', 'Caches, bundled and externally referenced assets'], browserMirrorRevision: mirror.revision }
      downloadBlob(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }), `geocorp-browser-copy-${mirror.savedAt.slice(0, 10)}.json`)
      toast(t('backup.mirrorDownloaded', 'Browser-copy download started. Check your downloads; it may be older than the project volume.'), 'info')
    } catch { toast(t('backup.mirrorFailed', 'Could not read the browser copy. No records were changed.'), 'error') }
    finally { setBusy(false) }
  }
  const saveSnapshot = async () => {
    setBusy(true)
    try {
      const snapshot = createRecordSnapshot(localStorage)
      const text = JSON.stringify(snapshot, null, 2)
      const filename = `geocorp-records-${snapshot.createdAt.slice(0, 10)}.json`
      const picker = (window as Window & { showSaveFilePicker?: (options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileSystemFileHandle> }).showSaveFilePicker
      if (picker) {
        const handle = await picker.call(window, { suggestedName: filename, types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }] })
        const writable = await handle.createWritable()
        try { await writable.write(text); await writable.close() }
        catch (error) { try { await writable.abort() } catch { /* original error is more useful */ }; throw error }
        const saved = await handle.getFile()
        if (await saved.text() !== text) throw new Error('File verification failed')
        toast(t('backup.snapshotSaved', 'Record snapshot saved and verified. It does not update automatically.'), 'success')
      } else {
        downloadBlob(new Blob([text], { type: 'application/json' }), filename)
        toast(t('backup.snapshotDownload', 'Download started. Check your browser’s downloads and move the file to your chosen project folder.'), 'info')
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      toast(t('backup.snapshotFailed', 'The snapshot could not be saved or verified. Your existing data was not changed.'), 'error')
    } finally { setBusy(false) }
  }
  return (
    <main className="page">
      <PageHeader eyebrow={t('nav.operations')} title={t('nav.backup')} description={t('backup.description')} />
      <Card title={t('backup.snapshotTitle', 'Save a local record snapshot')}>
        <div className="stack-3">
          <p className="t-sm">{t('backup.snapshotScope', 'Save a copy of the current local records, including companies, field definitions and available local history. Choose a folder when the browser offers a save dialog.')}</p>
          <p className="banner" data-tone="warning" role="status">{t('backup.snapshotWarning', 'The file is unencrypted and may contain company passwords, account data and private messages. Keep it in a protected location. It is a manual snapshot, not automatic project-file storage.')}</p>
          <p className="t-xs t-muted">{t('backup.snapshotLimit', 'Imported maps, browser caches, external or bundled assets and session tokens are not included. History is limited to what the app retained. Pause edits in other tabs while saving; unsaved in-memory changes are excluded. In-app restore and a complete backup are not yet available.')}</p>
          <div><Button variant="primary" icon="download" loading={busy} onClick={() => guard('backup.create', () => setConfirmSnapshot(true))}>{t('backup.snapshotAction', 'Save record snapshot')}</Button></div>
        </div>
      </Card>
      {window.__GEOCORP_PROFILE_MODE__ && <Card title={t('backup.mirrorTitle', 'Browser copy of project records')}>
        <div className="stack-3"><p className="t-sm">{t('backup.mirrorScope', 'Download the last browser copy independently of the project file. It can lag behind the project volume and excludes imported maps. It is unencrypted and may contain passwords and private data.')}</p>
          <label className="t-sm" htmlFor="browser-copy-select">{t('backup.mirrorSelect', 'Choose a browser copy')}</label>
          <select id="browser-copy-select" className="select" value={mirrorSelection} onChange={(event) => setMirrorSelection(event.target.value)}>
            {mirrorList.length === 0 && <option value="">{t('backup.mirrorNone', 'No browser copies found yet')}</option>}
            {mirrorList.map((copy) => <option key={copy.profileId} value={copy.profileId}>{copy.profileId === window.__GEOCORP_PROFILE_ID__ ? t('backup.mirrorCurrent', 'Current project') : t('backup.mirrorOther', 'Other project')} · {copy.profileId.slice(0, 8)} · {copy.savedAt} · r{copy.revision}</option>)}
          </select>
          <div className="row" style={{ gap: 'var(--sp-2)', flexWrap: 'wrap' }}><Button variant="secondary" icon="download" disabled={!mirrorSelection} loading={busy} onClick={() => guard('backup.create', () => setConfirmMirror(true))}>{t('backup.mirrorAction', 'Download browser copy')}</Button><Button variant="ghost" icon="refresh" onClick={() => void refreshMirrors()}>{t('maps.storageRefresh', 'Refresh')}</Button></div>
        </div>
      </Card>}
      <Card title={t('backup.unavailableTitle', 'Backup and restore unavailable')}>
        <div className="stack-3">
          <p className="t-sm" role="status">{t('backup.unavailableBody', 'This local demo does not yet create or restore complete backups. Automatic backups, encryption and verification are not available. Do not rely on this screen to protect your data.')}</p>
          <p className="t-xs t-muted">{t('backup.exportAlternative', 'You can export company records separately. Exports do not include all application data or map packages and are not a complete backup.')}</p>
          <div><Button variant="secondary" icon="download" onClick={() => navigate('/import-export')}>{t('nav.importExport')}</Button></div>
        </div>
      </Card>
      <ConfirmDialog open={confirmMirror} title={t('backup.mirrorTitle', 'Browser copy of project records')}
        body={t('backup.mirrorScope', 'Download the last browser copy independently of the project file. It can lag behind the project volume and excludes imported maps. It is unencrypted and may contain passwords and private data.')}
        confirmLabel={t('backup.mirrorAction', 'Download browser copy')} tone="primary" onCancel={() => setConfirmMirror(false)}
        onConfirm={() => guard('backup.create', () => { setConfirmMirror(false); if (!busy) void exportMirror() })} />
      <ConfirmDialog open={confirmSnapshot} title={t('backup.snapshotConfirmTitle', 'Save unencrypted local records?')}
        body={t('backup.snapshotConfirmBody', 'The file may contain passwords, personal data and private messages. Anyone who can read it can see them. This manual snapshot does not replace automatic storage or a complete backup.')}
        confirmLabel={t('backup.snapshotAction', 'Save record snapshot')} tone="primary" onCancel={() => setConfirmSnapshot(false)}
        onConfirm={() => guard('backup.create', () => { setConfirmSnapshot(false); if (!busy) void saveSnapshot() })} />
    </main>
  )
}

/* ------------------------------ Notifications ----------------------------- */
export function Notifications() {
  const t = useT()
  const toast = useToast()
  const navigate = useNavigate()
  const { notifications, markAllRead, clearNotification, actor } = useStore()
  const [tab, setTab] = useState<'all' | 'unread'>('all')
  /* Administrator-addressed records stay invisible to other roles. */
  const visible = notifications.filter((n) => (n.audience !== 'admin' && n.action?.kind !== 'account-approval') || actor.roleId === 'admin')
  const list = tab === 'unread' ? visible.filter((n) => !n.read) : visible

  return (
    <main className="page">
      <PageHeader
        eyebrow={t('nav.system')}
        title={t('nav.notifications')}
        description={t('notif.description')}
        actions={<Button variant="secondary" icon="check" onClick={() => { markAllRead(); toast(t('notif.allRead')) }}>{t('notif.markAllRead')}</Button>}
      />
      <Card flush>
        <div style={{ padding: 'var(--sp-4) var(--sp-5) 0' }}>
          <Tabs value={tab} onChange={setTab} items={[{ value: 'all', label: t('notif.all'), count: visible.length }, { value: 'unread', label: t('notif.unread'), count: visible.filter((n) => !n.read).length }]} />
        </div>
        {list.length === 0 ? (
          <div style={{ padding: 'var(--sp-8)', textAlign: 'center' }}>
            <Icon name="check" size={22} style={{ color: 'var(--success)' }} />
            <div className="t-sm" style={{ marginTop: 8, fontWeight: 560 }}>{t('notif.caughtUp')}</div>
            <div className="t-xs t-subtle">{t('notif.none')}</div>
          </div>
        ) : (
          <div>
            {list.map((n) => (
              <div key={n.id} className="notif-row" data-unread={!n.read}>
                <span className="notif-row__dot" />
                <div style={{ flex: 1 }}>
                  <div className="t-sm" style={{ fontWeight: 560 }}>{t(`notifItem.${n.id}.title`, n.title)}</div>
                  <div className="t-xs t-subtle" style={{ marginTop: 2 }}>{t(`notifItem.${n.id}.body`, n.body)}</div>
                  {n.action?.kind === 'account-approval' && (
                    <div style={{ marginTop: 'var(--sp-2)' }}>
                      <ApprovalButtons accountId={n.action.accountId} name={n.action.name} size="sm" />
                    </div>
                  )}
                  {n.action?.kind === 'company-added' && (
                    <div style={{ marginTop: 'var(--sp-2)' }}>
                      <Button size="sm" variant="secondary" icon="building" onClick={() => navigate(`/companies/${(n.action as { companyId: string }).companyId}`)}>{t('notif.viewRecord')}</Button>
                    </div>
                  )}
                </div>
                <span className="t-2xs t-subtle">{relative(n.at)}</span>
                <IconButton name="x" label={t('notif.clearOne', 'Clear notification')} onClick={() => clearNotification(n.id)} />
              </div>
            ))}
          </div>
        )}
      </Card>
    </main>
  )
}

/* ----------------------------------- Help --------------------------------- */
export function Help() {
  const t = useT()
  const navigate = useNavigate()
  const [open, setOpen] = useState<string | null>(null)
  const faqs = [
    { q: t('help.q1'), a: t('help.a1') },
    { q: t('help.q2'), a: t('help.a2') },
    { q: t('help.q3'), a: t('help.a3') },
    { q: t('help.q4'), a: t('help.a4') },
    { q: t('help.q5'), a: t('help.a5') },
  ]

  return (
    <main className="page">
      <PageHeader
        eyebrow={t('nav.system')}
        title={t('help.title')}
        description={t('help.description')}
      />
      <div className="help-hero">
        <div>
          <div className="t-h2">{t('help.start')}</div>
          <p className="t-sm t-muted" style={{ marginTop: 6, maxWidth: 520, lineHeight: 1.6 }}>
            {t('help.intro')}
          </p>
        </div>
        <div className="row" style={{ gap: 'var(--sp-3)', flexWrap: 'wrap' }}>
          <Button variant="primary" icon="building" onClick={() => navigate('/companies')}>{t('help.addCompany')}</Button>
          <Button variant="secondary" icon="map" onClick={() => navigate('/map')}>{t('help.exploreMap')}</Button>
        </div>
      </div>

      <div className="grid-dash-3">
        {[
          { icon: 'map' as const, title: t('help.mapping'), text: t('help.mappingText'), to: '/map' },
          { icon: 'list' as const, title: t('help.designing'), text: t('help.designingText'), to: '/form-builder' },
          { icon: 'sync' as const, title: t('help.offline'), text: t('help.offlineText'), to: '/sync' },
        ].map((c) => (
          <Card key={c.title} interactive>
            <span className="company-card__mark" style={{ background: 'color-mix(in oklab, var(--accent) 14%, transparent)', color: 'var(--accent)', marginBottom: 'var(--sp-3)' }}>
              <Icon name={c.icon} size={15} />
            </span>
            <div className="t-sm" style={{ fontWeight: 600 }}>{c.title}</div>
            <p className="t-xs t-subtle" style={{ marginTop: 3, lineHeight: 1.55 }}>{c.text}</p>
            <div style={{ marginTop: 'var(--sp-4)' }}>
              <Button size="sm" variant="secondary" iconRight="arrowRight" onClick={() => navigate(c.to)}>{t('help.open')}</Button>
            </div>
          </Card>
        ))}
      </div>

      <Card title={t('help.faq')} flush>
        <div>
          {faqs.map((f) => (
            <div key={f.q} className="faq" data-open={open === f.q}>
              <button className="faq__q" onClick={() => setOpen(open === f.q ? null : f.q)} aria-expanded={open === f.q}>
                <span>{f.q}</span>
                <Icon name={open === f.q ? 'chevronUp' : 'chevronDown'} size={14} />
              </button>
              {open === f.q && <div className="faq__a t-sm t-muted">{f.a}</div>}
            </div>
          ))}
        </div>
      </Card>

      <Card title={t('help.shortcuts')}>
        <div className="shortcut-grid">
          {[
            ['/', t('help.focusSearch')], ['n', t('action.newCompany')], ['Esc', t('help.closeDialog')],
            ['g then d', t('nav.dashboard')], ['g then m', t('nav.map')], ['?', t('help.showShortcuts')],
          ].map(([k, v]) => (
            <div key={k} className="row-between">
              <span className="t-xs t-muted">{v}</span>
              <span className="kbd">{k}</span>
            </div>
          ))}
        </div>
      </Card>
    </main>
  )
}
