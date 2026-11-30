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
  BASEMAP_EVENT, BASEMAP_REVISION_KEY, getActiveBasemapId, loadBasemaps, removeBasemap,
  saveBasemap, setActiveBasemapId, type StoredBasemap,
} from '../lib/basemap'
import {
  RASTER_EVENT, RASTER_REVISION_KEY, countRegionTiles, downloadPairedRegion, getActiveRasterId, validateRegion,
  listLayers, importMbtiles, saveTemporaryRaster, removeLayer, exportRasterPackage, RasterStorageError, TILE_BUDGET_LIMIT,
  type RasterLayer,
} from '../lib/rasterLayers'
import { downloadBlob } from '../lib/dataExchange'
import { useManagedLayers } from '../components/map/useManagedLayers'
import { LayerRowControls } from '../components/map/LayerRowControls'
import { LayerManagerDialog } from '../components/map/LayerManagerDialog'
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
  const navigate = useNavigate()
  const managed = useManagedLayers()
  const fileRef = useRef<HTMLInputElement>(null)
  const [basemaps, setBasemaps] = useState<StoredBasemap[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<StoredBasemap | null>(null)
  const rasterFileRef = useRef<HTMLInputElement>(null)
  const rasterDirectRef = useRef<HTMLInputElement>(null)
  const [rasterLayers, setRasterLayers] = useState<RasterLayer[]>([])
  const [rasterActiveId, setRasterActiveId] = useState<string | null>(() => getActiveRasterId())
  const [rasterBusy, setRasterBusy] = useState(false)
  const [saveFailure, setSaveFailure] = useState<{ file?: File; layerId?: string; reason: string } | null>(null)
  const [removingRaster, setRemovingRaster] = useState<RasterLayer | null>(null)
  const [downloadOpen, setDownloadOpen] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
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
    setActiveId(getActiveBasemapId())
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
      setRasterActiveId(getActiveRasterId())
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

  const customActive = activeId ? basemaps.find((b) => b.id === activeId) ?? null : null

  const importMap = async (file: File) => {
    setBusy(true)
    try {
      const text = await file.text()
      const record = await saveBasemap(file.name.replace(/\.[^.]+$/, ''), text, file)
      setActiveBasemapId(record.id)
      managed.vector.update(record.id, { visible: true })
      toast(t('maps.imported', 'Map saved and enabled in the viewers.'))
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
      const layer = await importMbtiles(file, { temporary: direct })
      managed.raster.update(layer.id, { visible: true, opacity: 1 })
      toast(direct ? t('raster.directOpened', 'Map opened directly for this session. Reopen it after reloading.') : t('raster.imported', 'Raster map saved and enabled in the viewers.'))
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
              accept=".geojson,.topojson,.json,.kml,.gpx,application/geo+json,application/json,application/vnd.google-earth.kml+xml,application/gpx+xml"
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
        <Card title={t('maps.activeMap', 'Active basemap')}>
          <div className="row-between">
            <span className="t-xs t-subtle">{t('maps.source', 'Source')}</span>
            <Badge tone={customActive ? 'info' : 'success'}>
              {customActive ? t('maps.custom', 'Custom map') : t('maps.builtin', 'Built-in')}
            </Badge>
          </div>
          <div className="divider" style={{ margin: 'var(--sp-3) 0' }} />
          <div className="row-between">
            <span className="t-xs t-subtle">{t('maps.mapName', 'Map')}</span>
            <span className="t-sm" style={{ fontWeight: 620 }}>{customActive ? customActive.name : t('maps.worldVector', 'World · Natural Earth')}</span>
          </div>
        </Card>
        <Card title={t('maps.details', 'Map details')}>
          <div className="row-between">
            <span className="t-xs t-subtle">{t('maps.features', 'Features')}</span>
            <span className="t-sm t-num" style={{ fontWeight: 620 }}>{customActive ? customActive.features.toLocaleString() : 177}</span>
          </div>
          <div className="divider" style={{ margin: 'var(--sp-3) 0' }} />
          <div className="row-between">
            <span className="t-xs t-subtle">{t('maps.size', 'Size')}</span>
            <span className="t-sm t-num" style={{ fontWeight: 620 }}>{customActive ? formatBytes(customActive.size) : '≈ 100 KB'}</span>
          </div>
          <div className="divider" style={{ margin: 'var(--sp-3) 0' }} />
          <div className="row-between">
            <span className="t-xs t-subtle">{t('maps.crs', 'Projection')}</span>
            <span className="t-sm t-num" style={{ fontWeight: 620 }}>WGS84 · EPSG:4326</span>
          </div>
        </Card>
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
          <p>{t('maps.formatsVector', 'Import map accepts GeoJSON, TopoJSON, KML and GPX. KML/GPX conversion supports common geometry and attributes, not all styles or extensions. WGS84 and explicitly declared Web Mercator GeoJSON/TopoJSON are supported.')}</p>
          <p>{t('maps.formatsRaster', 'Import MBTiles accepts raster MBTiles containing 256-pixel JPEG, PNG or WebP tiles in Web Mercator; vector MBTiles are not supported.')}</p>
          <p>{t('maps.formatsUnsupported', 'GeoPackage, shapefile, KMZ, geographic CSV, OSM PBF, GeoTIFF, georeferenced images, MVT and PMTiles cannot currently be imported as map layers. Convert suitable data to a supported format in GIS software first; keep your original and check the result and license.')}</p>
          <p>{t('maps.formatsLimits', 'Map imports have no fixed application size limit. Raster MBTiles are read in slices; vector files are loaded into memory. Browser memory, storage quota and device capacity remain finite, so large imports may fail or take a long time. Imports cannot be resumed. The separate downloader is limited to 1,500 tiles and 120 MiB of tile data.')}</p>
          <p>{t('maps.vectorPreviewNote', 'Use this map turns each layer on or off independently on the main map.')}</p>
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
              const active = activeId === b.id
              const stack = managed.layout.items.find((item) => item.key === `vector:${b.id}`)
              const overlay = managed.vector.overlays.find((item) => item.id === b.id)
              return (
                <div key={b.id} className="basemap-row">
                  <span className="basemap-row__icon"><Icon name="map" size={18} /></span>
                  <div className="basemap-row__meta">
                    <div className="t-sm" style={{ fontWeight: 620 }}>{b.name} {active && <Badge tone="success" dot>{t('maps.active', 'active')}</Badge>}</div>
                    <div className="t-2xs t-subtle">
                      {b.features.toLocaleString()} {t('maps.featuresLower', 'features')} · {formatBytes(b.size)} · {new Date(b.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                  <div className="basemap-row__actions">
                    {b.original && <Button size="sm" variant="ghost" icon="download" onClick={() => guard('maps.download', () => downloadBlob(b.original!, b.originalName || 'map'))}>{t('maps.exportOriginal', 'Export original')}</Button>}
                    <LayerRowControls name={b.name} inStack={stack?.inStack ?? true} visible={overlay?.visible ?? false} ready={Boolean(stack && overlay)}
                      onVisible={(visible) => managed.vector.update(b.id, { visible })}
                      onAdd={() => stack && managed.layout.patch(stack.key, { inStack: true })} />
                    <LayerImageryControls name={b.name} context={`vector:${b.id}`} layers={rasterLayers} activeId={rasterActiveId} />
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

      <details className="map-layer-settings" onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}>
        <summary>{t('overlays.advancedSettings', 'Layer order and display settings')}</summary>
        {advancedOpen && <LayerManagerDialog state={managed} onImport={() => guard('maps.import', () => fileRef.current?.click())} onZoom={(kind, id) => {
          const entry = managed.layout.items.find((item) => item.kind === kind && item.id === id)
          if (entry && !entry.inStack) managed.layout.patch(entry.key, { inStack: true })
          if (kind === 'raster') managed.raster.update(id, { visible: true })
          else managed.vector.update(id, { visible: true })
          navigate(`/map?layerKind=${kind}&layerId=${encodeURIComponent(id)}`)
        }} />}
      </details>

      <Card title={t('imagery.legendTitle', 'Imagery key')}><LayerImageryLegend showTitle={false} /></Card>
      <p className="t-xs t-muted">{t('overlays.rowBackgroundHelp', 'The buttons choose a real installed imagery background for this map. A paired view is preferred; otherwise the matching installed imagery is used. They do not convert the layer. Use this map controls the layer separately, and an opaque layer can hide the background.')}</p>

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
          const active = rasterActiveId === l.id
          const stack = managed.layout.items.find((item) => item.key === `raster:${l.id}`)
          const overlay = managed.raster.overlays.find((item) => item.layer.id === l.id)
          return (
            <div key={l.id} className="basemap-row">
              <span className="basemap-row__icon"><Icon name={l.kind === 'terrain' ? 'layers' : 'image'} size={18} /></span>
              <div className="basemap-row__meta">
                <div className="t-sm" style={{ fontWeight: 620 }}>
                  {l.name}{' '}
                  {active && <Badge tone="success" dot>{t('overlays.background', 'Background')}</Badge>}{' '}
                  {l.builtin && <Badge tone="info">{t('raster.bundled', 'Bundled demo')}</Badge>}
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
                <LayerRowControls name={l.name} inStack={stack?.inStack ?? true} visible={overlay?.visible ?? false} ready={Boolean(stack && overlay)}
                  onVisible={(visible) => managed.raster.update(l.id, { visible })}
                  onAdd={() => stack && managed.layout.patch(stack.key, { inStack: true })} />
                <LayerImageryControls name={l.name} context={`raster:${l.id}`} layer={l} layers={rasterLayers} activeId={rasterActiveId} />
                {l.temporary && <Button size="sm" variant="secondary" disabled={rasterBusy} onClick={() => guard('maps.import', () => void saveTemporary(l.id))}>{t('raster.saveTemporary', 'Save map')}</Button>}
                {!l.builtin && <Button size="sm" variant="ghost" icon="download" onClick={() => guard('maps.download', () => void exportRaster(l))}>{t('raster.pair.export', 'Export package')}</Button>}
                <Button size="sm" variant="ghost" icon="trash" aria-label={`${t('overlays.delete', 'Delete layer')} — ${l.name}`} onClick={() => guard('maps.delete', () => setRemovingRaster(l))}>{t('action.remove')}</Button>
              </div>
            </div>
          )
        })}
        <p className="t-2xs t-subtle" style={{ padding: 'var(--sp-3) var(--sp-4)', borderTop: '1px solid var(--line-subtle)', margin: 0, lineHeight: 1.6 }}>
          {t('overlays.simpleHelp', 'Use each map independently. The background is separate: turning off a layer does not hide it if it is also the background. An opaque layer may cover layers below it.')}<br />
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
  return (
    <main className="page">
      <PageHeader eyebrow={t('nav.operations')} title={t('nav.backup')} description={t('backup.description')} />
      <Card title={t('backup.unavailableTitle', 'Backup and restore unavailable')}>
        <div className="stack-3">
          <p className="t-sm" role="status">{t('backup.unavailableBody', 'This local demo does not yet create or restore complete backups. Automatic backups, encryption and verification are not available. Do not rely on this screen to protect your data.')}</p>
          <p className="t-xs t-muted">{t('backup.exportAlternative', 'You can export company records separately. Exports do not include all application data or map packages and are not a complete backup.')}</p>
          <div><Button variant="secondary" icon="download" onClick={() => navigate('/import-export')}>{t('nav.importExport')}</Button></div>
        </div>
      </Card>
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
