import clsx from 'clsx'
import { Icon } from '../ui/Icon'
import { useT } from '../../lib/i18n'
import type { ManagedLayers } from './useManagedLayers'
import type { MapTarget } from './useMapTargets'
import { setActiveRasterId } from '../../lib/rasterLayers'

/** Independent view filters; per-layer visibility is not changed by switching views. */
export function RasterVisibilityControls({ state }: { state: ManagedLayers }) {
  const t = useT()
  const control = (target: MapTarget) => {
    const layer = state.sourceFor(target)
    const enabled = state.targets.settings.enabled[target]
    const label = target === 'satellite' ? t('imagery.satellite', 'Satellite') : t('imagery.terrain', 'Terrain')
    return <button key={target} type="button" className={clsx('basemap-toggle__btn', enabled && 'basemap-toggle__btn--on')}
      aria-pressed={enabled} aria-label={label} title={layer ? `${label} — ${layer.name}` : label}
      onClick={() => { state.targets.setEnabled(target, !enabled); if (!enabled && layer) setActiveRasterId(layer.id) }}>
      <Icon name={target === 'satellite' ? 'image' : 'layers'} size={13} /><span>{label}</span>
    </button>
  }
  return <div className="basemap-toggle" role="group" aria-label={t('imagery.visibilityLabel', 'Satellite and terrain layer visibility')}>
    {control('satellite')}{control('terrain')}
  </div>
}
