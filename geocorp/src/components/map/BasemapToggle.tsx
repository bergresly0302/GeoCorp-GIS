import clsx from 'clsx'
import { Icon } from '../ui/Icon'
import { useT } from '../../lib/i18n'
import { getActiveBackgroundContext, getActiveBackgroundKind, pickLayerForKind, pickRowBackground, setActiveRasterId } from '../../lib/rasterLayers'
import { useRasterLayers } from './useRasterLayers'

/**
 * Satellite ⇄ Terrain quick switch, overlaid on every map viewer.
 *
 * One shared choice for the whole app (the active raster layer id, device-local):
 * tapping a segment prefers the active paired package, then a compatible
 * legacy source or a default.
 * A kind with no installed pack stays disabled until one is imported (Manage
 * offline maps). Rendering the toggle does NOT force a choice — viewers keep
 * whatever basemap is active; the toggle simply drives it.
 */
export function BasemapToggle({ className, onSelect }: { className?: string; onSelect?: (id: string) => void }) {
  const t = useT()
  const { layers, activeLayer } = useRasterLayers()
  const satellite = pickLayerForKind(layers, 'satellite', activeLayer)
  const terrain = pickLayerForKind(layers, 'terrain', activeLayer)
  const selectedKind = getActiveBackgroundKind(activeLayer?.id ?? null)
  const activeKind = activeLayer?.kind
  const kind = (selectedKind === activeKind ? selectedKind : null)
    ?? (activeLayer?.id === satellite?.id && activeLayer?.id !== terrain?.id ? 'satellite'
      : activeLayer?.id === terrain?.id && activeLayer?.id !== satellite?.id ? 'terrain'
        : activeKind === 'terrain' || activeKind === 'satellite' ? activeKind : null)

  const pick = (target: 'satellite' | 'terrain') => {
    const layer = target === 'satellite' ? satellite : terrain
    if (!layer) return
    if (onSelect) { onSelect(layer.id); return }
    // Keep the initiating row selected when its corresponding view is the
    // same source. Do not attach an unrelated background to that row.
    const context = getActiveBackgroundContext(activeLayer?.id ?? null)
    const row = context?.startsWith('raster:') ? layers.find((item) => item.id === context.slice('raster:'.length)) : undefined
    const validContext = context && (context.startsWith('vector:') || row)
      && pickRowBackground(layers, target, row)?.id === layer.id ? context : undefined
    setActiveRasterId(layer.id, target, validContext)
  }

  const btn = (target: 'satellite' | 'terrain', icon: 'image' | 'layers', label: string, layer: typeof satellite) => (
    <button
      type="button"
      className={clsx('basemap-toggle__btn', kind === target && 'basemap-toggle__btn--on')}
      aria-pressed={kind === target}
      disabled={!layer}
      title={layer ? `${label} — ${layer.name}` : t('imagery.unavailable', 'No offline pack installed — import one from Offline maps')}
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
