import { Button } from '../ui/primitives'
import { useT } from '../../lib/i18n'

/** Selecting an active layer shows it again; stopping it is a separate action. */
export function LayerRowControls({ name, inStack, visible, ready = true, selected = false, onVisible, onAdd, onActivate }: {
  name: string
  inStack: boolean
  visible: boolean
  ready?: boolean
  selected?: boolean
  onVisible: (visible: boolean) => void
  onAdd: () => void
  onActivate?: () => void
}) {
  const t = useT()
  const enabled = inStack && visible
  return <div className="layer-row-actions">
    <Button className="layer-panel__use-button" size="sm" variant={enabled ? 'primary' : 'secondary'} disabled={!ready}
      aria-pressed={enabled} aria-label={`${t('maps.activate', 'Use this map')} — ${name}`}
      onClick={() => { if (!inStack) onAdd(); onActivate?.(); onVisible(true) }}>
      {t('maps.activate', 'Use this map')}
    </Button>
    {enabled && selected && <span className="layer-row-actions__selected" aria-label={t('overlays.showingLayer', { name }, 'Showing {name}')}>{t('overlays.showing', 'Showing')}</span>}
    {enabled && <Button size="sm" variant="ghost" aria-label={`${t('overlays.stopUsing', 'Stop using this map')} — ${name}`} onClick={() => onVisible(false)}>{t('overlays.stopUsing', 'Stop using this map')}</Button>}
  </div>
}
