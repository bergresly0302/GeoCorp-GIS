import clsx from 'clsx'
import { Icon } from '../ui/Icon'
import { pickLayerForKind, type RasterKind } from '../../lib/rasterLayers'
import { useT } from '../../lib/i18n'
import type { ManagedLayers } from './useManagedLayers'

/** Independent toggles for the currently relevant satellite and terrain packs. */
export function RasterVisibilityControls({ state }: { state: ManagedLayers }) {
  const t = useT()
  const control = (kind: Extract<RasterKind, 'satellite' | 'terrain'>) => {
    // Keep the active pack when it already has the requested kind; otherwise
    // prefer its paired view before falling back to an installed source.
    const context = state.activeLayer ?? state.displayedRasters?.find((item) => item.visible && item.opacity > 0)?.layer ?? null
    const layer = context?.kind === kind ? context : pickLayerForKind(state.rasterLayers, kind, context)
    const entry = layer && state.layout.items.find((item) => item.key === `raster:${layer.id}`)
    const overlay = layer && state.raster.overlays.find((item) => item.layer.id === layer.id)
    const visible = Boolean(entry?.inStack && overlay?.visible)
    const label = kind === 'satellite' ? t('imagery.satellite', 'Satellite') : t('imagery.terrain', 'Terrain')
    return <button key={kind} type="button" className={clsx('basemap-toggle__btn', visible && 'basemap-toggle__btn--on')}
      aria-pressed={visible} aria-label={layer ? `${label} — ${layer.name}` : label} disabled={!layer || !entry || !overlay}
      title={layer ? `${label} — ${layer.name}` : t('imagery.unavailable', 'No offline pack installed — import one from Offline maps')}
      onClick={() => {
        if (!layer || !entry) return
        if (!visible && !entry.inStack) state.layout.patch(entry.key, { inStack: true })
        state.raster.update(layer.id, { visible: !visible })
      }}>
      <Icon name={kind === 'satellite' ? 'image' : 'layers'} size={13} /><span>{label}</span>
    </button>
  }
  return <div className="basemap-toggle" role="group" aria-label={t('imagery.visibilityLabel', 'Satellite and terrain layer visibility')}>
    {control('satellite')}{control('terrain')}
  </div>
}
