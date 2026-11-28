import clsx from 'clsx'
import { Icon } from '../ui/Icon'
import { useT } from '../../lib/i18n'
import { pickLayerForKind, setActiveRasterId } from '../../lib/rasterLayers'
import { useRasterLayers } from './useRasterLayers'
import { useMapTargets } from './useMapTargets'
import { useRasterOverlays } from './useRasterOverlays'
import { useStackLayout } from './useStackLayout'

/**
 * Satellite ⇄ Terrain quick switch, overlaid on every map viewer.
 *
 * One shared choice for the whole app (the active raster layer id, device-local):
 * tapping a segment prefers the matching view in the active paired package;
 * otherwise it falls back to another installed layer of the selected kind.
 * A kind with no installed pack stays disabled until one is imported (Manage
 * offline maps). Rendering the toggle does NOT force a choice — viewers keep
 * whatever basemap is active; the toggle simply drives it.
 */
export function BasemapToggle({ className, onSelect }: { className?: string; onSelect?: (id: string) => void }) {
  const t = useT()
  const { layers, activeLayer, activeId } = useRasterLayers()
  const { settings, setEnabled, assign } = useMapTargets()
  const raster = useRasterOverlays(layers, activeId)
  const layout = useStackLayout(layers.map((layer) => layer.id), [])
  const satellite = layers.find((layer) => layer.id === settings.sources.satellite) ?? pickLayerForKind(layers, 'satellite', activeLayer)
  const terrain = layers.find((layer) => layer.id === settings.sources.terrain) ?? pickLayerForKind(layers, 'terrain', activeLayer)
  const kind = activeLayer?.id === satellite?.id ? 'satellite' : activeLayer?.id === terrain?.id ? 'terrain' : activeLayer?.kind === 'terrain' || activeLayer?.kind === 'satellite' ? activeLayer.kind : null

  const pick = (target: 'satellite' | 'terrain') => {
    const layer = target === 'satellite' ? satellite : terrain
    if (layer) {
      setEnabled(target, true)
      assign(`raster:${layer.id}`, target, true, layer.kind === 'satellite' || layer.kind === 'terrain' ? { satellite: layer.kind === 'satellite', terrain: layer.kind === 'terrain' } : undefined)
      const entry = layout.items.find((item) => item.key === `raster:${layer.id}`)
      if (entry && !entry.inStack) layout.patch(entry.key, { inStack: true })
      const current = raster.overlays.find((item) => item.layer.id === layer.id)
      raster.update(layer.id, { visible: true, ...(current?.opacity === 0 ? { opacity: 1 } : {}) })
      onSelect ? onSelect(layer.id) : setActiveRasterId(layer.id)
    }
  }

  const btn = (target: 'satellite' | 'terrain', icon: 'image' | 'layers', label: string, layer: typeof satellite) => (
    <button
      type="button"
      className={clsx('basemap-toggle__btn', kind === target && 'basemap-toggle__btn--on')}
      aria-pressed={kind === target}
      disabled={!layer}
      title={layer ? label : t('imagery.unavailable', 'No offline pack installed — import one from Offline maps')}
      onClick={() => pick(target)}
    >
      <Icon name={icon} size={13} />
      <span>{label}</span>
    </button>
  )

  return (
    <div className={clsx('basemap-toggle', className)} role="group" aria-label={t('imagery.toggleLabel', 'Basemap imagery')}>
      {btn('satellite', 'image', t('imagery.satellite', 'Satellite'), satellite)}
      {btn('terrain', 'layers', t('imagery.terrain', 'Terrain'), terrain)}
    </div>
  )
}
