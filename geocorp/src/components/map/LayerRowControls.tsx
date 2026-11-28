import { Button } from '../ui/primitives'
import { useT } from '../../lib/i18n'

/** Inline stack controls; removing a row from the stack never deletes its data. */
export function LayerRowControls({ name, inStack, visible, ready = true, onVisible, onRemove, onAdd }: {
  name: string
  inStack: boolean
  visible: boolean
  ready?: boolean
  onVisible: (visible: boolean) => void
  onRemove: () => void
  onAdd: () => void
}) {
  const t = useT()
  return <div className="basemap-row__layer-controls" role="group" aria-label={`${t('overlays.layersButton', 'Layers')} — ${name}`}>
    <label className="basemap-row__visible">
      <input type="checkbox" checked={inStack && visible} disabled={!inStack || !ready} onChange={(e) => onVisible(e.target.checked)} aria-label={`${t('overlays.showLayer', 'Show layer')} — ${name}`} />
      <span>{t('overlays.visible', 'Visible')}</span>
    </label>
    {inStack
      ? <Button size="sm" variant="ghost" icon="x" aria-label={`${t('overlays.removeFromStack', 'Remove from stack')} — ${name}`} title={t('overlays.removeFromStack', 'Remove from stack')} onClick={onRemove} />
      : <Button size="sm" variant="secondary" onClick={onAdd}>{t('overlays.addToStack', 'Add to stack')}</Button>}
  </div>
}
