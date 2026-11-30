import clsx from 'clsx'
import { Icon } from '../ui/Icon'
import { useT } from '../../lib/i18n'
import { useLayerViews, type LayerView } from './useLayerViews'

/** Switch the shared display view without enabling or changing any layer. */
export function BasemapToggle({ className }: { className?: string }) {
  const t = useT()
  const { view, setView } = useLayerViews()
  const btn = (target: LayerView, icon: 'image' | 'layers') => <button type="button"
    className={clsx('basemap-toggle__btn', view === target && 'basemap-toggle__btn--on')}
    aria-pressed={view === target} onClick={() => setView(target)}>
    <Icon name={icon} size={13} /><span>{t(`imagery.${target}`)}</span>
  </button>
  return <div className={clsx('basemap-toggle', className)} role="group" aria-label={t('overlays.viewerView', 'Map view')}>
    {btn('satellite', 'image')}{btn('terrain', 'layers')}
  </div>
}
