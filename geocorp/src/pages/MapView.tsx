import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Badge, Button, Card, ConfirmDialog, EmptyState, IconButton, Menu, PageHeader, useDebounced, useToast,
} from '../components/ui/primitives'
import { Icon } from '../components/ui/Icon'
import { WorldMap } from '../components/map/WorldMap'
import { TileMap } from '../components/map/TileMap'
import { getActiveRasterId, removeLayer, setActiveRasterId, type RasterLayer } from '../lib/rasterLayers'
import { removeBasemap } from '../lib/basemap'
import { useRasterLayers } from '../components/map/useRasterLayers'
import { BasemapToggle } from '../components/map/BasemapToggle'
import { VectorOverlayManager } from '../components/map/VectorOverlayManager'
import { useVectorOverlays } from '../components/map/useVectorOverlays'
import { useRasterOverlays } from '../components/map/useRasterOverlays'
import { DetailsPanel } from '../components/map/DetailsPanel'
import { CompanyForm } from '../components/CompanyForm'
import { markerColor } from '../components/map/geo'
import { useStore } from '../lib/store'
import { useT } from '../lib/i18n'
import { categoryLabel } from '../lib/categoryLabels'
import { money, relative } from '../lib/format'
import { statuses } from '../lib/seed'
import type { Company } from '../lib/types'
import { useGuardedAction } from '../components/ui/PermissionGate'
import { ErrorBoundary } from '../components/ui/ErrorBoundary'
import { GcpPanel } from '../components/map/GcpPanel'
import {
  loadControlPoints, saveControlPoints, loadControlPointCrs, saveControlPointCrs,
  transformPoint, type ControlPoint,
} from '../lib/georef'

/**
 * Interactive map screen.
 *
 * Layout follows the map specification: floating toolbar and synced company list
 * on the left, details panel on the right, markers + popup in the middle.
 */
export function MapView() {
  const navigate = useNavigate()
  const toast = useToast()
  const t = useT()
  const guard = useGuardedAction()
  const { companies, categories, archiveCompany } = useStore()
  const [params] = useSearchParams()

  const [selectedId, setSelectedId] = useState<string | null>(params.get('focus'))
  const [detailsOpen, setDetailsOpen] = useState(Boolean(params.get('focus')))
  const [listOpen, setListOpen] = useState(true)
  const [labels, setLabels] = useState(false)
  const [markersOn, setMarkersOn] = useState(true)
  const [search, setSearch] = useState('')
  const q = useDebounced(search, 160)
  const [category, setCategory] = useState('all')
  const [importance, setImportance] = useState('all')
  const [type, setType] = useState('all')
  const [status, setStatus] = useState('all')
  const [focusToken, setFocusToken] = useState(0)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Company | null>(null)
  const [gcpOpen, setGcpOpen] = useState(false)
  const [overlaysOpen, setOverlaysOpen] = useState(false)
  const [worldBaseVisible, setWorldBaseVisible] = useState(() => {
    try { return localStorage.getItem('geocorp.map.world-base-visible.v1') !== 'false' } catch { return true }
  })
  useEffect(() => { try { localStorage.setItem('geocorp.map.world-base-visible.v1', String(worldBaseVisible)) } catch { /* memory only */ } }, [worldBaseVisible])
  const [removingLayer, setRemovingLayer] = useState<{ type: 'vector'; id: string; name: string } | { type: 'raster'; layer: RasterLayer } | null>(null)
  const { overlays, update: updateOverlay, move: moveOverlay } = useVectorOverlays()
  const [gcps, setGcps] = useState<ControlPoint[]>(() => loadControlPoints())
  const [gcpCrs, setGcpCrs] = useState<string>(() => loadControlPointCrs())
  const [captureMode, setCaptureMode] = useState(false)

  /* Control points are device-local — persist on every change. */
  useEffect(() => { saveControlPoints(gcps) }, [gcps])

  const addGcp = (lng: number, lat: number) => {
    const src = transformPoint('EPSG:4326', gcpCrs, lng, lat)
    setGcps((pts) => [...pts, { id: crypto.randomUUID(), lng, lat, srcE: src?.[0] ?? null, srcN: src?.[1] ?? null }])
  }

  const gcpUpdatePoint = (id: string, patch: Partial<Pick<ControlPoint, 'srcE' | 'srcN'>>) =>
    setGcps((pts) => pts.map((pt) => (pt.id === id ? { ...pt, ...patch } : pt)))

  const gcpRemovePoint = (id: string) => {
    setGcps((pts) => pts.filter((pt) => pt.id !== id))
  }

  const gcpReprojectAll = (crs: string) =>
    setGcps((pts) => pts.map((pt) => {
      const src = transformPoint('EPSG:4326', crs, pt.lng, pt.lat)
      return { ...pt, srcE: src?.[0] ?? null, srcN: src?.[1] ?? null }
    }))

  const gcpChangeCrs = (crs: string) => {
    setGcpCrs(crs)
    saveControlPointCrs(crs)
    gcpReprojectAll(crs)
  }

  const { layers: rasterLayers, activeLayer, activeId: activeRasterId } = useRasterLayers()
  const { overlays: rasterOverlays, update: updateRasterOverlay, move: moveRasterOverlay } = useRasterOverlays(rasterLayers, activeRasterId)

  const selected = companies.find((c) => c.id === selectedId) ?? null

  const importanceOptions = useMemo(
    () => [...new Set(companies.map((c) => c.importance).filter(Boolean))].sort(),
    [companies],
  )
  const typeOptions = useMemo(
    () => [...new Set(companies.map((c) => c.type).filter(Boolean))].sort(),
    [companies],
  )
  const clearAllFilters = () => { setSearch(''); setCategory('all'); setImportance('all'); setType('all'); setStatus('all') }

  /* Search + attribute filters drive both markers and the synced list */
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return companies.filter((c) => {
      if (c.archived) return false
      if (category !== 'all' && c.categoryId !== category) return false
      if (importance !== 'all' && c.importance !== importance) return false
      if (type !== 'all' && c.type !== type) return false
      if (status !== 'all' && c.statusId !== status) return false
      if (!needle) return true
      return [c.name, c.city, c.address].join(' ').toLowerCase().includes(needle)
    })
  }, [companies, q, category, importance, type, status])

  const located = filtered.filter((c) => c.lat !== null && c.lng !== null)
  const unlocated = filtered.filter((c) => c.lat === null || c.lng === null)

  const focusCompany = (id: string) => {
    setSelectedId(id)
    setDetailsOpen(true)
    setFocusToken((t) => t + 1)
  }

  const openEdit = (company: Company) => {
    setEditing(company)
    setFormOpen(true)
  }

  /* Keep the details panel in step with markers removed from the map */
  useEffect(() => {
    if (selectedId && !companies.some((c) => c.id === selectedId && !c.archived)) {
      setSelectedId(null)
      setDetailsOpen(false)
    }
  }, [companies, selectedId])

  /* In-map display controls, rendered inside the engines' top-right control stack
     right after the reset-view target button: Satellite ⇄ Terrain, Markers, Labels. */
  const viewerControls = (
    <div className="map-hud" role="toolbar" aria-label={t('map.displayControls', 'Map display controls')}>
      <BasemapToggle />
      <button
        className="map-hud__pill"
        data-on={markersOn}
        onClick={() => setMarkersOn((v) => !v)}
        aria-pressed={markersOn}
        aria-label={t('map.markers', { n: located.length })}
        title={t('map.markers', { n: located.length })}
      >
        <Icon name={markersOn ? 'pin' : 'eyeOff'} size={14} />
        <span className="map-hud__label">{t('map.markersShort', 'Markers')}</span>
        <span className="map-hud__count" aria-hidden="true">{located.length}</span>
      </button>
      <button
        className="map-hud__pill"
        data-on={labels}
        onClick={() => setLabels((v) => !v)}
        aria-pressed={labels}
        aria-label={labels ? t('map.labelsOff') : t('map.labelsOn')}
        title={labels ? t('map.labelsOff') : t('map.labelsOn')}
      >
        <Icon name="list" size={14} />
        <span className="map-hud__label">{t('map.labelsShort', 'Labels')}</span>
      </button>
    </div>
  )

  return (
    <main className="page page--map">
      <PageHeader
        eyebrow={t('nav.map')}
        title={t('map.title')}
        description={t('map.description')}
        actions={
          <>
            <Badge tone="neutral">{t('map.onMap', { n: located.length })}</Badge>
            {unlocated.length > 0 && <Badge tone="warning">{t('map.unlocatedCount', { n: unlocated.length })}</Badge>}
            <Button variant="secondary" icon="download" onClick={() => guard('data.export', () => toast(t('map.exportImage')))}>{t('map.exportImage')}</Button>
            <Button variant="primary" icon="plus" onClick={() => guard('companies.create', () => { setEditing(null); setFormOpen(true) })}>{t('action.addCompany')}</Button>
          </>
        }
      />

      <div className="map-workspace" data-list={listOpen}>
        {/* ------------------------------ Toolbar ------------------------------ */}
        <Card flush className="map-toolbar-card">
          <div className="map-toolbar">
            <div className="search-field">
              <Icon name="search" size={13} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('map.findPlaceholder')}
                aria-label={t('action.search')}
              />
              {search && <IconButton name="x" label={t('action.clear')} size={12} onClick={() => setSearch('')} />}
            </div>
            <select
              className="select select--sm"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              aria-label={t('common.category')}
            >
              <option value="all">{t('map.allCategories')}</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{categoryLabel(t, c)}</option>)}
            </select>
            <select
              className="select select--sm"
              value={importance}
              onChange={(e) => setImportance(e.target.value)}
              aria-label={t('io.attrImportance', 'Importance')}
            >
              <option value="all">{t('filter.allImportance', 'All importance')}</option>
              {importanceOptions.map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
            <select
              className="select select--sm"
              value={type}
              onChange={(e) => setType(e.target.value)}
              aria-label={t('io.attrType', 'Type')}
            >
              <option value="all">{t('filter.allType', 'All types')}</option>
              {typeOptions.map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
            <select
              className="select select--sm"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              aria-label={t('common.status')}
            >
              <option value="all">{t('common.all', 'All')}</option>
              {statuses.map((s) => <option key={s.id} value={s.id}>{t(`status.${s.id}`, s.name)}</option>)}
            </select>
            <div className="map-toolbar__row">
              <Menu
                trigger={(p) => (
                  <button className="map-toggle" data-on={Boolean(activeLayer)} {...p} title={t('raster.layers', 'Map layers')}>
                    <Icon name="layers" size={13} />
                    <span style={{ maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {activeLayer ? activeLayer.name : t('raster.vector', 'Vector — Natural Earth')}
                    </span>
                    <Icon name="chevronDown" size={12} />
                  </button>
                )}
              >
                {(close) => (
                  <>
                    <button className="menu__item" onClick={() => { close(); setActiveRasterId(null) }}>
                      <Icon name="globe" size={14} />
                      <span style={{ flex: 1, textAlign: 'start' }}>{t('raster.vector', 'Vector — Natural Earth')}</span>
                      {!activeLayer && <Icon name="check" size={13} />}
                    </button>
                    {rasterLayers.map((l) => (
                      <button key={l.id} className="menu__item" onClick={() => { close(); setActiveRasterId(l.id) }}>
                        <Icon name={l.kind === 'terrain' ? 'layers' : 'image'} size={14} />
                        <span style={{ flex: 1, minWidth: 0, textAlign: 'start' }}>
                          <span className="t-sm" style={{ display: 'block', fontWeight: 540 }}>{l.name}</span>
                          <span className="t-2xs t-subtle">{t('raster.kind.' + l.kind, l.kind)} · z{l.minZoom}–{l.maxZoom}</span>
                        </span>
                        {activeLayer?.id === l.id && <Icon name="check" size={13} />}
                      </button>
                    ))}
                    <div className="menu__sep" />
                    <button className="menu__item" onClick={() => { close(); navigate('/map-data') }}>
                      <Icon name="settings" size={14} />
                      <span style={{ flex: 1, textAlign: 'start' }}>{t('raster.manage', 'Manage offline maps…')}</span>
                    </button>
                  </>
                )}
              </Menu>
              <button className="map-toggle" data-on={overlays.some((layer) => layer.visible) || rasterOverlays.some((item) => item.visible && item.layer.id !== activeLayer?.id)} onClick={() => setOverlaysOpen(true)}>
                <Icon name="layers" size={13} /> {t('overlays.stackTitle', 'Map overlays')}
              </button>
              <button
                className="map-toggle"
                data-on={gcpOpen}
                aria-pressed={gcpOpen}
                onClick={() => setGcpOpen((v) => !v)}
                title={t('gcp.title', 'Control points & re-projection')}
              >
                <Icon name="target" size={13} />
                {t('gcp.toggle', 'Control points')}{gcps.length > 0 ? ` (${gcps.length})` : ''}
              </button>
              <button
                className="map-toggle"
                data-on={listOpen}
                onClick={() => setListOpen((v) => !v)}
                aria-pressed={listOpen}
                title={t('map.showList')}
              >
                <Icon name="layers" size={13} />
                {listOpen ? t('map.hideList') : t('map.showList')}
              </button>
            </div>
          </div>
        </Card>

        {/* --------------------------- Company list --------------------------- */}
        {listOpen && (
          <Card flush className="map-list">
            <div className="map-list__head">
              <span className="t-xs" style={{ fontWeight: 620, textTransform: 'uppercase', letterSpacing: '0.07em' }}>
                {t('nav.companies')}
              </span>
              <Badge tone="neutral">{filtered.length}</Badge>
            </div>
            {filtered.length === 0 ? (
              <div style={{ padding: 'var(--sp-4)' }}>
                <EmptyState
                  icon="search"
                  title={t('map.noResults')}
                  text={t('map.noResults')}
                  action={<Button size="sm" variant="secondary" onClick={clearAllFilters}>{t('action.clearFilters')}</Button>}
                />
              </div>
            ) : (
              <div className="map-list__scroll">
                {filtered.map((c) => {
                  const cat = categories.find((x) => x.id === c.categoryId)
                  const unlocatedRow = c.lat === null || c.lng === null
                  return (
                    <button
                      key={c.id}
                      className="map-list__item"
                      data-active={c.id === selectedId}
                      onClick={() => (unlocatedRow ? navigate(`/companies/${c.id}`) : focusCompany(c.id))}
                    >
                      <span className="map-list__dot" style={{ background: markerColor(c.categoryId) }} />
                      <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                        <span className="map-list__name t-truncate">{c.name}</span>
                        <span className="map-list__meta t-truncate">
                          {unlocatedRow ? t('common.unlocated') : `${c.city} · ${categoryLabel(t, cat)}`}
                        </span>
                      </span>
                      <Icon name={unlocatedRow ? 'warning' : 'chevronRight'} size={12} style={{ color: 'var(--fg-subtle)' }} />
                    </button>
                  )
                })}
              </div>
            )}
          </Card>
        )}

        {/* -------------------------------- Map ------------------------------- */}
        <div className="map-stage" data-details={detailsOpen && Boolean(selected)}>
          {/* The map is contained on its own: if a record breaks rendering, the
              toolbar, list and details panel stay usable around it. */}
          <ErrorBoundary scope="boundary.map" onReset={() => setSelectedId(null)}>
          {activeLayer ? (
            <TileMap
              layer={activeLayer}
              overlays={overlays}
              rasterOverlays={rasterOverlays}
              companies={filtered}
              categories={categories}
              statuses={statuses}
              selectedId={selectedId}
              onSelect={(id) => setSelectedId(id)}
              labels={labels}
              showMarkers={markersOn}
              height={620}
              focusToken={focusToken}
              suppressPopup={detailsOpen}
              onDetails={(id) => focusCompany(id)}
              onEdit={openEdit}
              controlPoints={gcps}
              captureMode={captureMode && gcpOpen}
              onCapture={addGcp}
              controls={viewerControls}
            />
          ) : (
          <WorldMap
            overlays={overlays}
            showBaseMap={worldBaseVisible}
            useCustomBasemap={false}
            companies={filtered}
            categories={categories}
            statuses={statuses}
            selectedId={selectedId}
            /* Marker click opens the popup only — the panel opens from
               "View full details", the synced list, or the reopen bar. */
            onSelect={(id) => setSelectedId(id)}
            labels={labels}
            showMarkers={markersOn}
            height={620}
            focusToken={focusToken}
            /* The details panel supersedes the popup; showing both overlaps them */
            suppressPopup={detailsOpen}
            onDetails={(id) => focusCompany(id)}
            onEdit={openEdit}
            controlPoints={gcps}
            captureMode={captureMode && gcpOpen}
            onCapture={addGcp}
            controls={viewerControls}
          />
          )}
          </ErrorBoundary>


          {/* ------------------ Control points workbench ------------------- */}
          {gcpOpen && (
            <GcpPanel
              points={gcps}
              crs={gcpCrs}
              captureMode={captureMode}
              onToggleCapture={() => setCaptureMode((v) => !v)}
              onCrsChange={gcpChangeCrs}
              onRecomputeAll={() => gcpReprojectAll(gcpCrs)}
              onUpdatePoint={gcpUpdatePoint}
              onRemovePoint={gcpRemovePoint}
              onClearAll={() => { setGcps([]); toast(t('gcp.cleared', 'Control points cleared')) }}
              onClose={() => { setGcpOpen(false); setCaptureMode(false) }}
            />
          )}

          {/* ------------------------- Details panel ------------------------- */}
          {detailsOpen && selected && (
            <ErrorBoundary scope="boundary.details" onReset={() => setDetailsOpen(false)}>
            <DetailsPanel
              company={selected}
              category={categories.find((c) => c.id === selected.categoryId)}
              status={statuses.find((s) => s.id === selected.statusId)}
              onClose={() => setDetailsOpen(false)}
              onCenter={() => setFocusToken((t) => t + 1)}
              onEdit={() => openEdit(selected)}
            />
            </ErrorBoundary>
          )}
        </div>
      </div>

      {!detailsOpen && selected && (
        <Card className="map-reopen">
          <div className="row-between">
            <div className="row" style={{ gap: 'var(--sp-3)' }}>
              <span className="map-popup__mark" style={{ background: markerColor(selected.categoryId) }}>
                {selected.name.charAt(0)}
              </span>
              <div>
                <div className="t-sm" style={{ fontWeight: 560 }}>{selected.name}</div>
                <div className="t-xs t-subtle">{selected.city} · {money(selected.revenue)} · updated {relative(selected.updatedAt)}</div>
              </div>
            </div>
            <div className="row" style={{ gap: 'var(--sp-2)' }}>
              <Button size="sm" variant="secondary" icon="expand" onClick={() => setDetailsOpen(true)}>{t('action.open')}</Button>
              <Button size="sm" variant="ghost" icon="archive" onClick={() => { archiveCompany(selected.id); toast(t('details.archived', { name: selected.name })) }}>{t('action.archive')}</Button>
            </div>
          </div>
        </Card>
      )}

      <VectorOverlayManager
        open={overlaysOpen && !removingLayer}
        onClose={() => setOverlaysOpen(false)}
        onImport={() => { setOverlaysOpen(false); navigate('/map-data') }}
        rasterActive={Boolean(activeLayer)}
        worldBaseVisible={worldBaseVisible}
        updateWorldBase={setWorldBaseVisible}
        overlays={overlays}
        update={updateOverlay}
        move={moveOverlay}
        rasterOverlays={rasterOverlays}
        activeRasterId={activeLayer?.id}
        updateRaster={(id, patch) => {
          updateRasterOverlay(id, patch)
          if (!activeRasterId && patch.visible) setActiveRasterId(id)
        }}
        moveRaster={moveRasterOverlay}
        removeVector={(id, name) => guard('maps.delete', () => setRemovingLayer({ type: 'vector', id, name }))}
        removeRaster={({ layer }) => guard('maps.delete', () => setRemovingLayer({ type: 'raster', layer }))}
      />
      {removingLayer && <ConfirmDialog
        open
        title={t('raster.removeTitle', 'Remove this layer?')}
        body={(removingLayer.type === 'vector'
          ? t('maps.removeBody', '“{name}” will be deleted from this device. The built-in map stays available.').replace('{name}', removingLayer.name)
          : (removingLayer.layer.packageId
            ? t('raster.pair.removeBody', '“{name}” and its paired view will be deleted from this device.')
            : t('raster.removeBody', '“{name}” will be deleted from this device. The bundled demos and the vector map stay available.')).replace('{name}', removingLayer.layer.name))}
        confirmLabel={t('action.remove')}
        onCancel={() => setRemovingLayer(null)}
        onConfirm={() => guard('maps.delete', () => {
          const item = removingLayer
          const removedActive = item.type === 'raster' && Boolean(activeLayer && (activeLayer.id === item.layer.id || (item.layer.packageId && activeLayer.packageId === item.layer.packageId)))
          const replacement = item.type === 'raster' && removedActive
            ? rasterOverlays.find((entry) => entry.visible && entry.layer.id !== item.layer.id && (!item.layer.packageId || entry.layer.packageId !== item.layer.packageId))?.layer
            : undefined
          setRemovingLayer(null)
          void (item.type === 'vector' ? removeBasemap(item.id) : removeLayer(item.layer.id))
            .then(() => {
              if (replacement && !getActiveRasterId()) setActiveRasterId(replacement.id)
              toast(t('raster.removed', 'Layer removed'), 'warning')
            })
            .catch(() => toast(t('raster.pair.removeFailed', 'Could not remove the map package'), 'error'))
        })}
      />}
      <CompanyForm
        open={formOpen}
        company={editing}
        onClose={() => { setFormOpen(false); setEditing(null) }}
        onSaved={(saved) => {
          setSelectedId(saved.id)
          setDetailsOpen(true)
          setFocusToken((t) => t + 1)
        }}
      />
    </main>
  )
}
