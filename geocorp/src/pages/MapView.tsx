import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Badge, Button, Card, ConfirmDialog, EmptyState, IconButton, Menu, PageHeader, useDebounced, useToast,
} from '../components/ui/primitives'
import { Icon } from '../components/ui/Icon'
import { WorldMap } from '../components/map/WorldMap'
import { TileMap } from '../components/map/TileMap'
import { getRasterExtent, setActiveRasterId } from '../lib/rasterLayers'
import { vectorBounds, type LayerFocus } from '../lib/layerExtent'
import { useSelectedLayer } from '../components/map/useSelectedLayer'
import { useManagedLayers } from '../components/map/useManagedLayers'
import { BasemapToggle } from '../components/map/BasemapToggle'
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
  const [archiveTarget, setArchiveTarget] = useState<Company | null>(null)
  const [gcpOpen, setGcpOpen] = useState(false)
  const managed = useManagedLayers()
  const { rasterLayers, activeLayer, activeId: activeRasterId, drawingStack, displayedRasters, displayedVectors, worldBaseVisible, referenceRaster } = managed
  const [layerFocus, setLayerFocus] = useState<LayerFocus | null>(null)
  const lastLayerRequest = useRef('')
  const layerRequestSequence = useRef(0)
  const selectedLayerRequest = useSelectedLayer()
  const linkedKind = params.get('layerKind')
  const linkedId = params.get('layerId')
  const selectedRequest = !params.get('focus') && !(linkedKind && linkedId) ? selectedLayerRequest : null
  const focusKind = linkedKind ?? selectedRequest?.kind ?? null
  const focusId = linkedId ?? selectedRequest?.id ?? null
  useEffect(() => {
    if ((focusKind !== 'raster' && focusKind !== 'vector') || !focusId) {
      if (lastLayerRequest.current) { layerRequestSequence.current++; lastLayerRequest.current = '' }
      return
    }
    const key = `${focusKind}:${focusId}:${selectedRequest?.token ?? 'link'}`
    if (lastLayerRequest.current && lastLayerRequest.current !== key) { layerRequestSequence.current++; lastLayerRequest.current = '' }
    const raster = focusKind === 'raster' ? managed.raster.overlays.find((item) => item.layer.id === focusId) : undefined
    const vector = focusKind === 'vector' ? managed.vector.overlays.find((item) => item.id === focusId) : undefined
    if (!raster && !vector) return // Imported layers load asynchronously.
    if (lastLayerRequest.current === key) return
    lastLayerRequest.current = key
    const sequence = ++layerRequestSequence.current
    void (async () => {
      try {
        // Explicit Use this map actions use metadata only: deriving bounds by
        // scanning an unindexed, very large archive could stall the viewer.
        const bounds = raster?.layer.bounds
        const metadataBounds = bounds && bounds.every(Number.isFinite) && bounds[0] >= -180 && bounds[2] <= 180 && bounds[0] < bounds[2] && bounds[1] >= -85.05112878 && bounds[3] <= 85.05112878 && bounds[1] < bounds[3] ? bounds : null
        const extent = raster ? (selectedRequest ? metadataBounds ? { bounds: metadataBounds, minZoom: raster.layer.minZoom, maxZoom: raster.layer.maxZoom } : null : await getRasterExtent(raster.layer)) : vector ? { bounds: vectorBounds(vector.data) } : null
        if (!extent?.bounds) throw new Error('No drawable extent')
        if (sequence === layerRequestSequence.current) setLayerFocus({ ...extent, bounds: extent.bounds, token: sequence })
      } catch {
        if (sequence === layerRequestSequence.current) toast(selectedRequest ? t('overlays.selectedExtentMissing', 'The layer is active, but its coverage is unknown. Pan and zoom to its location manually.') : t('overlays.extentError', 'Could not determine this layer’s coverage. Check that its data is available and valid.'), 'warning')
      }
    })()
  }, [focusKind, focusId, selectedRequest, managed.raster.overlays, managed.vector.overlays, t, toast])
  useEffect(() => () => { layerRequestSequence.current++; lastLayerRequest.current = '' }, [])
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

  // A raster overlay may conceal the background, but selecting imagery must not
  // alter any saved layer visibility, opacity, or ordering.
  const backgroundMayBeCovered = Boolean(activeLayer && displayedRasters.some((item) =>
    item.visible && item.opacity > 0 && item.layer.id !== activeLayer.id))

  /* Background choice is independent of the overlay stack. */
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
                    <span>{t('overlays.background', 'Background')}</span>
                    <span style={{ maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {activeLayer ? activeLayer.name : t('raster.vector', 'Vector — Natural Earth')}
                    </span>
                    <Icon name="chevronDown" size={12} />
                  </button>
                )}
              >
                {(close) => (
                  <>
                    <button className="menu__item" onClick={() => { close(); managed.setWorldBaseVisible(true); setActiveRasterId(null) }}>
                      <Icon name="globe" size={14} />
                      <span style={{ flex: 1, textAlign: 'start' }}>{t('raster.vector', 'Vector — Natural Earth')}</span>
                      {!activeLayer && <Icon name="check" size={13} />}
                    </button>
                    {rasterLayers.map((l) => (
                      <button key={l.id} className="menu__item" onClick={() => { close(); managed.activateRaster(l.id) }}>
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
          {referenceRaster ? (
            <TileMap
              layer={referenceRaster}
              anchorIsBase={Boolean(activeLayer)}
              independentBackground={Boolean(activeLayer)}
              preserveViewOnLayerChange
              layerFocus={layerFocus}
              overlays={displayedVectors}
              rasterOverlays={displayedRasters}
              drawingStack={drawingStack}
              baseInStack={managed.layout.items.some((entry) => entry.kind === 'raster' && entry.id === activeRasterId && entry.inStack)}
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
            layerFocus={layerFocus}
            overlays={displayedVectors}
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
          {backgroundMayBeCovered && <div className="map-background-notice" role="status" data-testid="background-covered-warning">
            <Icon name="warning" size={16} aria-hidden="true" />
            <span>{t('map.backgroundCovered', 'A visible raster layer may cover the selected imagery. Try turning it off in Offline maps. Imagery also depends on coverage and zoom; layer settings have not been changed.')}</span>
            <Button size="sm" variant="secondary" onClick={() => navigate('/map-data')}>{t('map.manageLayers', 'Manage layers')}</Button>
          </div>}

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
              <Button size="sm" variant="ghost" icon="archive" onClick={() => guard('companies.archive', () => setArchiveTarget(selected))}>{t('action.archive')}</Button>
            </div>
          </div>
        </Card>
      )}

      <ConfirmDialog open={Boolean(archiveTarget)} title={t('detail.archiveTitle')}
        body={t('detail.archiveBody', { name: archiveTarget?.name ?? '' })} confirmLabel={t('action.archive')} tone="danger"
        onCancel={() => setArchiveTarget(null)} onConfirm={() => guard('companies.archive', () => {
          if (archiveTarget) { archiveCompany(archiveTarget.id); toast(t('details.archived', { name: archiveTarget.name })) }
          setArchiveTarget(null)
        })} />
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
