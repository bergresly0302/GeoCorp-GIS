import { Icon } from '../ui/Icon'
import { useT } from '../../lib/i18n'
import type { LayerView } from './useLayerViews'

/** Assign this layer to a view; never activates or converts its data. */
export function LayerImageryControls({ name, view, onSelect }: { name: string; view: LayerView | null; onSelect: (view: LayerView) => void }) {
  const t = useT()
  return <div className="layer-panel__kind" role="group" aria-label={t('overlays.assignView', { name }, 'Display view for {name}')}>
    {(['satellite', 'terrain'] as const).map((kind) => <button key={kind} type="button" className="layer-panel__kind-button" data-kind={kind}
      aria-pressed={view === kind} aria-label={t('overlays.assignViewKind', { kind: t(`imagery.${kind}`), name }, 'Assign {name} to {kind}')}
      onClick={() => onSelect(kind)}>
      <Icon name={kind === 'satellite' ? 'satellite' : 'terrain'} size={14} aria-hidden="true" />
      <span>{t(`imagery.${kind}`)}</span>
      {view === kind && <Icon name="check" size={13} className="layer-panel__kind-check" aria-hidden="true" />}
    </button>)}
    {!view && <span className="layer-panel__source t-2xs t-subtle">{t('overlays.chooseView', 'Choose a view')}</span>}
  </div>
}
export function LayerImageryLegend({ showTitle = true }: { showTitle?: boolean }) {
  const t = useT()
  return <div className="imagery-legend" aria-label={t('imagery.legendTitle', 'Imagery key')}>
    {showTitle && <strong>{t('imagery.legendTitle', 'Imagery key')}</strong>}
    <div className="imagery-legend__items">
      <span><span className="imagery-legend__swatch" data-kind="satellite"><Icon name="satellite" size={13} aria-hidden="true" /></span>{t('imagery.satellite', 'Satellite')}</span>
      <span><span className="imagery-legend__swatch" data-kind="terrain"><Icon name="terrain" size={13} aria-hidden="true" /></span>{t('imagery.terrain', 'Terrain')}</span>
    </div>
    <span>{t('overlays.assignmentLegend', 'A check marks the view assigned to this layer. Assignment does not change the layer’s data.')}</span>
  </div>
}
