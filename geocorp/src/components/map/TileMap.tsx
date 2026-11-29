import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { Icon } from '../ui/Icon'
import { MapPopup } from './MapPopup'
import { initialOf, markerColor } from './geo'
import { getTileBytes, setActiveRasterId, type RasterLayer } from '../../lib/rasterLayers'
import { GcpPins } from './GcpPins'
import { lngLatToWebMercator, type ControlPoint } from '../../lib/georef'
import type { Category, Company, StatusDef } from '../../lib/types'
import { useT } from '../../lib/i18n'
import { categoryLabel } from '../../lib/categoryLabels'
import { drawVectorOverlays, type VectorOverlay } from '../../lib/vectorOverlays'
import { rasterZoomBounds } from '../../lib/mapZoom'
import type { RasterOverlay } from './useRasterOverlays'
import { paintIndependentMap, paintLayerStack, rasterTileWindow, type DrawingLayer } from '../../lib/rasterStack'
import { fitMercatorBounds, type LayerFocus } from '../../lib/layerExtent'

/**
 * Google-Maps-style offline raster engine.
 *
 * Reference grid: Web Mercator (EPSG:3857), the same tiling every consumer
 * web map uses — one world pixel = one CSS pixel, tiles addressed by `{z}/{x}/{y}`.
 * Tiles come from MBTiles packs (bundled demos, imported archives, or a region
 * downloaded on this device) — no network is ever needed to *view* the map.
 * Companies are re-projected into the same grid, so markers, clusters, the
 * popup, scale bar and readout all stay in register with the imagery.
 */

const TILE = 256
/** ESPG:3857 — latitude is clamped to the projection's valid envelope. */
const MAX_LAT = 85.05112878
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

const worldSize = (zoom: number) => TILE * Math.pow(2, zoom)

const lngToWorldX = (lng: number, zoom: number) => ((lng + 180) / 360) * worldSize(zoom)

const latToWorldY = (lat: number, zoom: number) => {
  const s = Math.sin((clamp(lat, -MAX_LAT, MAX_LAT) * Math.PI) / 180)
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * worldSize(zoom)
}

const worldXToLng = (x: number, zoom: number) => (x / worldSize(zoom)) * 360 - 180

const worldYToLat = (y: number, zoom: number) => {
  const n = Math.PI - (2 * Math.PI * y) / worldSize(zoom)
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)))
}

const NICE_STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000]

interface View { camX: number; camY: number; zoom: number }

const viewFor = (layer: RasterLayer): View => {
  const zoom = clamp(layer.center?.[2] ?? Math.min(5, layer.maxZoom), layer.minZoom, layer.maxZoom)
  const lng = layer.center?.[0] ?? 10.5
  const lat = layer.center?.[1] ?? 53.5
  return { camX: lngToWorldX(lng, zoom), camY: latToWorldY(lat, zoom), zoom }
}

interface Props {
  layer: RasterLayer
  companies: Company[]
  categories: Category[]
  statuses: StatusDef[]
  selectedId: string | null
  onSelect: (id: string | null) => void
  labels: boolean
  showMarkers?: boolean
  height?: number
  /**
   * full — interactive chrome; preview — inert, page scrolls over it;
   * compact — interactive (pan/zoom/pick) but chrome is minimal (zoom only).
   */
  variant?: 'full' | 'preview' | 'compact'
  focusToken?: number
  layerFocus?: LayerFocus | null
  suppressPopup?: boolean
  onDetails?: (id: string) => void
  onEdit?: (company: Company) => void
  canEdit?: boolean
  /** Extra in-map controls rendered in the top-right stack, after the reset/target button. */
  controls?: React.ReactNode
  /** Imported WGS84 vector maps composited above the raster basemap. */
  overlays?: VectorOverlay[]
  /** Other raster sources stacked over the selected base, from bottom to top. */
  rasterOverlays?: RasterOverlay[]
  drawingStack?: DrawingLayer[]
  baseInStack?: boolean
  /** False when a raster is used only to establish a shared coordinate grid. */
  anchorIsBase?: boolean
  /** Draw the selected background separately from all enabled overlays. */
  independentBackground?: boolean
  /** Keep the same center and zoom when the background changes. */
  preserveViewOnLayerChange?: boolean
  /** A single location pin (e.g. the form's chosen coordinate), screen-projected. */
  pin?: { lat: number; lng: number } | null
  /** Control points captured on the canvas (persisted by the caller). */
  controlPoints?: ControlPoint[]
  /** When true, a canvas click drops a control point instead of clearing selection. */
  captureMode?: boolean
  onCapture?: (lng: number, lat: number) => void
}

export function TileMap({
  layer, companies, categories, statuses, selectedId, onSelect, labels,
  showMarkers = true, height = 560, variant = 'full', focusToken = 0, layerFocus = null,
  suppressPopup = false, onDetails, onEdit, canEdit = true,
  controlPoints = [], captureMode = false, onCapture, pin = null, controls, overlays, rasterOverlays, drawingStack, baseInStack = true, anchorIsBase = true,
  independentBackground = false, preserveViewOnLayerChange = false,
}: Props) {
  const t = useT()
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 800, h: height })
  const [view, setView] = useState<View>(() => viewFor(layer))
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null)
  const [cursor, setCursor] = useState<{ lat: number; lng: number } | null>(null)
  const [tilesVersion, setTilesVersion] = useState(0)
  const drag = useRef<{ x: number; y: number; camX: number; camY: number; moved: boolean } | null>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ dist: number; mid: { x: number; y: number }; zoom: number; camX: number; camY: number } | null>(null)
  const tileCache = useRef(new Map<string, HTMLImageElement>())
  const tileQueue = useRef(new Set<string>())
  const tileMissing = useRef(new Set<string>())
  const generation = useRef(0)

  /* Fresh camera + caches when the layer *changes* (by id — a mere object-identity
     refresh from the layer list must not clobber the user's pan/zoom). */
  /* StrictMode re-invokes effects on mount — apply the default camera only when
     the layer actually changed, so the re-run can't clobber a focus request. */
  const appliedLayerRef = useRef<{ id: string; packageId?: string } | null>(null)
  useEffect(() => {
    generation.current += 1
    tileCache.current.clear()
    tileQueue.current.clear()
    tileMissing.current.clear()
    if (appliedLayerRef.current?.id !== layer.id) {
      const previousLayer = appliedLayerRef.current
      const samePackage = Boolean(layer.packageId && previousLayer?.packageId === layer.packageId)
      appliedLayerRef.current = { id: layer.id, packageId: layer.packageId }
      if (!samePackage && (!preserveViewOnLayerChange || !previousLayer)) setView(viewFor(layer))
    }
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [layer.id])

  /* Measure */
  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const measure = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width && rect.height) setSize({ w: rect.width, h: rect.height })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [height])

  // Source zooms above 21 remain reachable, subject to numeric safety.
  const baseSetting = rasterOverlays?.find((item) => item.layer.id === layer.id)
  const baseVisible = anchorIsBase && (independentBackground || (baseInStack && (baseSetting?.visible ?? true)))
  const baseOpacity = independentBackground ? 1 : baseSetting?.opacity ?? 1
  const visibleRasters = useMemo(() => (rasterOverlays ?? []).filter((item) => item.visible && item.opacity > 0 && (independentBackground || !anchorIsBase || item.layer.id !== layer.id)), [rasterOverlays, layer.id, anchorIsBase, independentBackground])
  const zoomBounds = useMemo(() => {
    const shown = [...(baseVisible && baseOpacity > 0 ? [layer] : []), ...visibleRasters.map((item) => item.layer)]
    return rasterZoomBounds(shown.length ? Math.min(...shown.map((item) => item.minZoom)) : 0, shown.length ? Math.max(...shown.map((item) => item.maxZoom)) : layer.maxZoom)
  }, [layer, visibleRasters, baseVisible, baseOpacity])

  const toScreen = useCallback(
    (lng: number, lat: number, v: View = view): [number, number] => {
      const wx = lngToWorldX(lng, v.zoom)
      const wy = latToWorldY(lat, v.zoom)
      return [wx - v.camX + size.w / 2, wy - v.camY + size.h / 2]
    },
    [view, size],
  )

  const screenToLngLat = useCallback(
    (px: number, py: number) => {
      const wx = px + view.camX - size.w / 2
      const wy = py + view.camY - size.h / 2
      return { lng: worldXToLng(wx, view.zoom), lat: worldYToLat(wy, view.zoom) }
    },
    [view, size],
  )

  /* ------------------------------ Painting ------------------------------ */
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.max(1, Math.round(size.w * dpr))
    canvas.height = Math.max(1, Math.round(size.h * dpr))
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    /* Ocean/backdrop — a neutral deep slate behind the imagery */
    ctx.fillStyle = '#0d141d'
    ctx.fillRect(0, 0, size.w, size.h)

    const left = view.camX - size.w / 2
    const top = view.camY - size.h / 2

    /* Coverage rectangle (packs carry bounds metadata) */
    if (baseVisible && baseOpacity > 0 && layer.bounds) {
      const [lon0, lat0, lon1, lat1] = layer.bounds
      const x0 = lngToWorldX(lon0, view.zoom) - left
      const y0 = latToWorldY(lat1, view.zoom) - top
      const x1 = lngToWorldX(lon1, view.zoom) - left
      const y1 = latToWorldY(lat0, view.zoom) - top
      ctx.fillStyle = '#131c27'
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0)
      ctx.strokeStyle = 'rgba(94, 234, 212, 0.22)'
      ctx.lineWidth = 1
      ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1)
    }

    /* Every source uses its own native tile zoom on the shared Mercator grid.
       Missing overlay tiles stay transparent, never covering lower layers. */
    const drawRaster = (source: RasterLayer, opacity: number, isBase: boolean) => {
      // A high-minzoom source has no overview tiles. Avoid enumerating its
      // potentially enormous number of tiles when zoomed out below that level.
      const window = rasterTileWindow(source, view.zoom, left, top, size.w, size.h)
      if (!window) return
      const { zoom: tileZoom, pixelSize: tilePx, minX: tx0, maxX: tx1, minY: ty0, maxY: ty1 } = window
      ctx.save()
      ctx.globalAlpha = opacity
      for (let ty = ty0; ty <= ty1; ty++) {
        for (let tx = tx0; tx <= tx1; tx++) {
          const key = `${source.id}:${tileZoom}/${tx}/${ty}`
          const img = tileCache.current.get(key)
          const dx = tx * tilePx - left
          const dy = ty * tilePx - top
          if (img) {
            tileCache.current.delete(key)
            tileCache.current.set(key, img)
            ctx.imageSmoothingEnabled = true
            ctx.imageSmoothingQuality = 'high'
            ctx.drawImage(img, dx, dy, tilePx, tilePx)
          } else {
            if (isBase) { ctx.fillStyle = '#16202c'; ctx.fillRect(dx, dy, tilePx, tilePx) }
            if (!tileQueue.current.has(key) && !tileMissing.current.has(key)) {
              tileQueue.current.add(key)
              const requestedGeneration = generation.current
              void getTileBytes(source, tileZoom, tx, ty).then((bytes) => {
                if (requestedGeneration !== generation.current) return
                if (!bytes) {
                  tileQueue.current.delete(key)
                  tileMissing.current.add(key)
                  if (tileMissing.current.size > 5000) tileMissing.current.delete(tileMissing.current.values().next().value as string)
                  return
                }
                const isPng = bytes.length > 3 && bytes[0] === 0x89 && bytes[1] === 0x50
                const isWebp = bytes.length > 11 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45
                const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: isPng ? 'image/png' : isWebp ? 'image/webp' : 'image/jpeg' })
                const url = URL.createObjectURL(blob)
                const image = new Image()
                image.onload = () => {
                  URL.revokeObjectURL(url)
                  if (requestedGeneration !== generation.current) return
                  tileQueue.current.delete(key)
                  const cache = tileCache.current
                  cache.set(key, image)
                  while (cache.size > 420) cache.delete(cache.keys().next().value as string)
                  setTilesVersion((v) => v + 1)
                }
                image.onerror = () => { URL.revokeObjectURL(url); if (requestedGeneration === generation.current) { tileQueue.current.delete(key); tileMissing.current.add(key) } }
                image.src = url
              }).catch(() => {
                if (requestedGeneration === generation.current) { tileQueue.current.delete(key); tileMissing.current.add(key) }
              })
            }
          }
        }
      }
      ctx.restore()
    }
    const projectOverlay = (lng: number, lat: number): [number, number] => [lngToWorldX(lng, view.zoom) - left, latToWorldY(lat, view.zoom) - top]
    const paintRaster = (item: RasterOverlay) => drawRaster(item.layer, item.opacity, false)
    const paintVector = (item: VectorOverlay) => drawVectorOverlays(ctx, [item], projectOverlay, worldSize(view.zoom), 'geometry')
    const paintLabels = (items: VectorOverlay[]) => drawVectorOverlays(ctx, items, projectOverlay, worldSize(view.zoom), 'labels')
    if (drawingStack && independentBackground && baseVisible) {
      paintIndependentMap(layer, drawingStack, (background) => drawRaster(background, 1, true), paintRaster, paintVector, paintLabels)
    } else if (drawingStack) {
      if (baseVisible && baseOpacity > 0) drawRaster(layer, baseOpacity, true)
      paintLayerStack(drawingStack, anchorIsBase ? layer.id : null, paintRaster, paintVector, paintLabels)
    } else {
      if (baseVisible && baseOpacity > 0) drawRaster(layer, baseOpacity, true)
      visibleRasters.forEach(({ layer: source, opacity }) => drawRaster(source, opacity, false))
      if (overlays?.length) drawVectorOverlays(ctx, overlays, projectOverlay, worldSize(view.zoom))
    }
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [size, view, layer, tilesVersion, overlays, visibleRasters, baseVisible, baseOpacity, drawingStack, anchorIsBase, independentBackground])

  /* ------------------------------ Markers ------------------------------- */
  const located = useMemo(
    () => companies.filter((c): c is Company & { lat: number; lng: number } => c.lat !== null && c.lng !== null),
    [companies],
  )

  const nodes = useMemo(() => {
    const placed = located.map((c) => {
      const [x, y] = toScreen(c.lng, c.lat)
      return { id: c.id, lat: c.lat, lng: c.lng, x, y }
    })
    if (variant === 'preview') return placed.map((p) => ({ key: p.id, x: p.x, y: p.y, members: [p] }))
    /* Screen-space grid clustering (56 px cells) */
    const grid = new Map<string, { x: number; y: number; members: typeof placed }>()
    for (const p of placed) {
      const key = `${Math.floor(p.x / 56)}:${Math.floor(p.y / 56)}`
      const cell = grid.get(key)
      if (cell) {
        cell.x += (p.x - cell.x / cell.members.length) / (cell.members.length + 1)
        cell.y += (p.y - cell.y / cell.members.length) / (cell.members.length + 1)
        cell.members.push(p)
      } else {
        grid.set(key, { x: p.x, y: p.y, members: [p] })
      }
    }
    return [...grid.entries()].map(([key, cell]) => ({ key, x: cell.x, y: cell.y, members: cell.members }))
  }, [located, toScreen, variant])

  const byId = useMemo(() => new Map(companies.map((c) => [c.id, c])), [companies])
  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories])
  const statusById = useMemo(() => new Map(statuses.map((s) => [s.id, s])), [statuses])
  const selected = selectedId ? byId.get(selectedId) ?? null : null
  const popupAnchor = selected && selected.lat !== null && selected.lng !== null && !suppressPopup
    ? toScreen(selected.lng, selected.lat)
    : null

  /* ---------------------------- Interaction ----------------------------- */
  const zoomAt = useCallback((factor: number, px = size.w / 2, py = size.h / 2) => {
    setView((v) => {
      const zoom = clamp(v.zoom + Math.log2(factor), zoomBounds.min, zoomBounds.max)
      const s = Math.pow(2, zoom - v.zoom)
      /* Keep the world point under the cursor fixed on screen */
      const camX = (px + v.camX - size.w / 2) * s - px + size.w / 2
      const camY = (py + v.camY - size.h / 2) * s - py + size.h / 2
      return { camX, camY, zoom }
    })
  }, [size, zoomBounds])

  const reset = () => setView(viewFor(layer))
  const centerOn = useCallback((lng: number, lat: number, zoom?: number) => {
    setView((v) => {
      const z = clamp(zoom ?? Math.max(v.zoom, Math.min(5, layer.maxZoom)), zoomBounds.min, zoomBounds.max)
      return { camX: lngToWorldX(lng, z), camY: latToWorldY(lat, z), zoom: z }
    })
  }, [layer.maxZoom, zoomBounds])

  const lastLayerFocus = useRef(0)
  useEffect(() => {
    if (!layerFocus || layerFocus.token === lastLayerFocus.current) return
    lastLayerFocus.current = layerFocus.token
    setView(fitMercatorBounds(layerFocus.bounds, size.w, size.h, layerFocus.minZoom ?? 0, (layerFocus.maxZoom ?? 19) + 3))
  }, [layerFocus, size.w, size.h])

  /* useRef(0): a mount-time focusToken must not be swallowed */
  const lastFocus = useRef(0)
  useEffect(() => {
    if (focusToken === lastFocus.current) return
    lastFocus.current = focusToken
    const c = selectedId ? byId.get(selectedId) : undefined
    if (c && c.lat !== null && c.lng !== null) centerOn(c.lng, c.lat)
  }, [focusToken, selectedId, byId, centerOn])

  const localPoint = (e: { clientX: number; clientY: number }) => {
    const rect = hostRef.current!.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    if (variant === 'preview') return
    const p = localPoint(e)
    pointers.current.set(e.pointerId, p)
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      pinch.current = {
        dist: Math.hypot(a.x - b.x, a.y - b.y),
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        zoom: view.zoom,
        camX: view.camX,
        camY: view.camY,
      }
      drag.current = null
      return
    }
    drag.current = { x: p.x, y: p.y, camX: view.camX, camY: view.camY, moved: false }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const p = localPoint(e)
    setCursor(screenToLngLat(p.x, p.y))
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, p)

    /* Pinch zoom + pan */
    if (pinch.current && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      const p0 = pinch.current
      const factor = dist / Math.max(1, p0.dist)
      const zoom = clamp(p0.zoom + Math.log2(factor), zoomBounds.min, zoomBounds.max)
      const s = Math.pow(2, zoom - p0.zoom)
      /* Zoom about the initial midpoint, then translate by the mid drift */
      const camX = (p0.mid.x + p0.camX - size.w / 2) * s - mid.x + size.w / 2
      const camY = (p0.mid.y + p0.camY - size.h / 2) * s - mid.y + size.h / 2
      setView({ camX, camY, zoom })
      return
    }

    const d = drag.current
    if (!d) return
    const dx = p.x - d.x
    const dy = p.y - d.y
    if (!d.moved) {
      if (Math.hypot(dx, dy) < 4) return
      d.moved = true
      ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    }
    setView((v) => ({ ...v, camX: d.camX - dx, camY: d.camY - dy }))
  }

  const endPointer = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) pinch.current = null
    if (pointers.current.size === 0) {
      window.setTimeout(() => { drag.current = null }, 0)
    }
  }

  /* Native non-passive wheel listener — React registers wheel handlers as
     passive, where preventDefault() is ignored and the page would scroll. */
  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (variant === 'preview') return /* inert previews let the page scroll */
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      zoomAt(e.deltaY < 0 ? 1.25 : 1 / 1.25, e.clientX - rect.left, e.clientY - rect.top)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [variant, zoomAt])

  const onDoubleClick = (e: React.MouseEvent) => {
    const p = localPoint(e)
    zoomAt(1.7, p.x, p.y)
  }

  const onCanvasClick = (e: React.MouseEvent) => {
    if (drag.current?.moved) return
    if (captureMode && onCapture) {
      const p = localPoint(e)
      const ll = screenToLngLat(p.x, p.y)
      onCapture(ll.lng, ll.lat)
      return
    }
    onSelect(null)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    const pan = 80
    switch (e.key) {
      case '+': case '=': e.preventDefault(); zoomAt(1.3); break
      case '-': e.preventDefault(); zoomAt(1 / 1.3); break
      case 'ArrowLeft': e.preventDefault(); setView((v) => ({ ...v, camX: v.camX - pan })); break
      case 'ArrowRight': e.preventDefault(); setView((v) => ({ ...v, camX: v.camX + pan })); break
      case 'ArrowUp': e.preventDefault(); setView((v) => ({ ...v, camY: v.camY - pan })); break
      case 'ArrowDown': e.preventDefault(); setView((v) => ({ ...v, camY: v.camY + pan })); break
      default: break
    }
  }

  /* ------------------------------ Chrome -------------------------------- */
  const centreLat = useMemo(() => worldYToLat(view.camY, view.zoom), [view])
  const mpp = useMemo(
    () => (156543.03392 * Math.cos((centreLat * Math.PI) / 180)) / Math.pow(2, view.zoom),
    [centreLat, view.zoom],
  )
  const bar = useMemo(() => {
    const metres = mpp * 96
    let chosen = NICE_STEPS[NICE_STEPS.length - 1]
    for (const step of NICE_STEPS) {
      if (step >= metres) { chosen = step; break }
    }
    return { width: Math.max(28, Math.min(220, chosen / mpp)), label: chosen >= 1000 ? `${chosen / 1000} km` : `${chosen} m` }
  }, [mpp])

  return (
    <div
      ref={hostRef}
      className={clsx('map-shell', variant === 'preview' && 'map-shell--preview')}
      style={{ height }}
      data-markers={showMarkers ? 'on' : 'off'}
    >
      <canvas
        ref={canvasRef}
        className={clsx('map-canvas-raster', captureMode && 'map-canvas--capturing')}
        role="application"
        aria-label={t('map.canvasLabel')}
        tabIndex={variant === 'preview' ? -1 : 0}
        style={{ width: size.w, height: size.h, touchAction: 'none' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onPointerLeave={() => { pointers.current.clear(); pinch.current = null; drag.current = null; setCursor(null); setHover(null) }}
        onDoubleClick={onDoubleClick}
        onClick={onCanvasClick}
        onKeyDown={onKeyDown}
      />

      {/* ------------------------------ Markers ------------------------------ */}
      {showMarkers && (
        <div className={clsx('marker-layer', captureMode && 'marker-layer--capturing')} aria-hidden={variant === 'preview'}>
          {nodes.map((node) => {
            const single = node.members.length === 1
            const member = single ? byId.get(node.members[0].id) : undefined
            const isSelected = single && node.members[0].id === selectedId
            const color = single && member ? markerColor(member.categoryId) : 'var(--accent)'

            if (!single) {
              return (
                <button
                  key={node.key}
                  className="cluster"
                  style={{ left: node.x, top: node.y }}
                  onClick={(e) => { e.stopPropagation(); zoomAt(1.9, node.x, node.y) }}
                  aria-label={t('map.clusterLabel', { n: node.members.length })}
                  title={t('map.companiesCount', { n: node.members.length })}
                >
                  <span className="cluster__ring" />
                  <span className="cluster__count">{node.members.length}</span>
                </button>
              )
            }
            return (
              <button
                key={node.key}
                className="marker"
                data-selected={isSelected || undefined}
                data-sync={member?.syncState}
                style={{ left: node.x, top: node.y, ['--marker-color' as string]: color }}
                onClick={(e) => {
                  e.stopPropagation()
                  if (drag.current?.moved) return
                  onSelect(node.members[0].id)
                }}
                onPointerEnter={(e) => {
                  if (e.pointerType === 'touch') return
                  setHover({ id: node.members[0].id, x: node.x, y: node.y })
                }}
                onPointerLeave={() => setHover(null)}
                onFocus={() => setHover({ id: node.members[0].id, x: node.x, y: node.y })}
                onBlur={() => setHover(null)}
                aria-label={`${member?.name ?? t('common.company')}${isSelected ? t('map.selectedSuffix') : ''}`}
                aria-pressed={isSelected}
              >
                <span className="marker__dot">{member ? initialOf(member.name) : ''}</span>
                {labels && member && <span className="marker__label">{member.name}</span>}
              </button>
            )
          })}

          {hover && byId.get(hover.id) && (() => {
            const c = byId.get(hover.id)!
            const cat = catById.get(c.categoryId)
            return (
              <div className="map-tooltip" style={{ left: hover.x, top: hover.y }} role="tooltip">
                <strong>{c.name}</strong>
                <span className="row" style={{ gap: 5 }}>
                  <span className="map-tooltip__swatch" style={{ background: cat?.color }} />
                  {categoryLabel(t, cat)} · {c.city}
                </span>
              </div>
            )
          })()}
        </div>
      )}

      {/* ------------------------------ Location pin ------------------------------ */}
      {pin && (() => {
        const [x, y] = toScreen(pin.lng, pin.lat)
        return (
          <div className="location-pin" style={{ left: x, top: y }} aria-hidden="true">
            <Icon name="pin" size={22} strokeWidth={2} />
          </div>
        )
      })()}

      {/* ------------------------- Control-point pins ------------------------- */}
      <GcpPins points={controlPoints} project={(lng, lat) => toScreen(lng, lat)} />

      {/* -------------------------------- Popup -------------------------------- */}
      {popupAnchor && selected && !suppressPopup && variant !== 'preview' && (
        <MapPopup
          company={selected}
          category={catById.get(selected.categoryId)}
          status={statusById.get(selected.statusId)}
          anchor={{ x: popupAnchor[0], y: popupAnchor[1] }}
          bounds={{ w: size.w, h: size.h }}
          canEdit={canEdit}
          onClose={() => onSelect(null)}
          onDetails={() => onDetails?.(selected.id)}
          onEdit={() => onEdit?.(selected)}
          onCenter={() => selected.lng !== null && selected.lat !== null && centerOn(selected.lng, selected.lat, layer.maxZoom)}
        />
      )}

      {/* ------------------------------- Controls ------------------------------ */}
      {variant !== 'preview' && (
        <>
          <div className="map-controls" role="group" aria-label={t('map.navigation')}>
            <button className="map-ctrl" onClick={() => zoomAt(1.45)} aria-label={t('map.zoomIn')} title={t('map.zoomIn')}>
              <Icon name="plus" size={15} />
            </button>
            <button className="map-ctrl" onClick={() => zoomAt(1 / 1.45)} aria-label={t('map.zoomOut')} title={t('map.zoomOut')}>
              <Icon name="minus" size={15} />
            </button>
            {variant === 'full' && (
              <button className="map-ctrl" onClick={reset} aria-label={t('map.resetView')} title={t('map.resetView')}>
                <Icon name="target" size={15} />
              </button>
            )}
            {variant === 'full' && controls}
          </div>

          {variant === 'full' && (<>
          <div className="map-compass" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
              <circle cx="12" cy="12" r="9.5" opacity="0.35" />
              <path d="M12 5.5 14.2 12 12 10.6 9.8 12 12 5.5Z" fill="currentColor" stroke="none" />
              <path d="M12 18.5 9.8 12 12 13.4l2.2-1.4-2.2 6.5Z" fill="currentColor" opacity="0.35" stroke="none" />
            </svg>
            <span className="t-2xs">{t('map.northShort')}</span>
          </div>

          <div className="map-scale" aria-hidden="true">
            <div className="map-scale__bar" style={{ width: bar.width }} />
            <span className="t-2xs t-num">{bar.label}</span>
          </div>

          {cursor && (() => {
            const [e3857, n3857] = lngLatToWebMercator(cursor.lng, cursor.lat)
            return (
              <div className="map-readout map-readout--en" aria-live="off" dir="ltr">
                <span className="t-2xs t-subtle">EPSG:3857</span>
                <span className="t-num t-2xs">E {Math.round(e3857).toLocaleString('en-US')} · N {Math.round(n3857).toLocaleString('en-US')}</span>
              </div>
            )
          })()}

          <div className="map-readout" aria-live="off" dir="ltr">
            <span className="t-2xs t-subtle">{t('map.zoomLabel', 'Zoom')}</span>
            <span className="t-num" style={{ fontWeight: 620 }}>{view.zoom.toFixed(1)}</span>
            {baseVisible && baseOpacity > 0 && <span className="t-2xs t-subtle">{' '}· {t('map.nativeTileZoom', 'Max source tile zoom')} {layer.maxZoom}{view.zoom > layer.maxZoom ? ` · ${t('map.overscaled', 'Magnified, no additional source detail')}` : ''}</span>}
            <span className="t-2xs t-subtle">
              {' '}· {cursor
                ? `${t('map.lat', 'Lat')} ${cursor.lat.toFixed(4)} | ${t('map.lng', 'Lng')} ${cursor.lng.toFixed(4)}`
                : t('map.markersCount', '{n} markers').replace('{n}', String(nodes.length))}
            </span>
          </div>

          <div className="map-basemap-badge" role="note">
            <Icon name="layers" size={12} />
            <span className="t-xs">{layer.name}</span>
            <button type="button" className="map-basemap-badge__clear"
              aria-label={t('map.useBundled', 'Use the built-in map')}
              title={t('map.useBundled', 'Use the built-in map')}
              onClick={() => setActiveRasterId(null)}>
              <Icon name="x" size={11} />
            </button>
          </div>

          </>)}
          <div className="map-attribution">{[...new Set([...(baseVisible && baseOpacity > 0 ? [layer.attribution] : []), ...visibleRasters.map((item) => item.layer.attribution)].filter(Boolean))].join(' · ')}</div>
        </>
      )}
    </div>
  )
}
