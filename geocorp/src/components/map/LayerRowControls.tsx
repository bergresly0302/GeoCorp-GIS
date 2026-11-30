import { Button } from '../ui/primitives'
import { useT } from '../../lib/i18n'

/** One independent map action per layer; disabling does not delete stored data. */
export function LayerRowControls({ name, inStack, visible, ready = true, onVisible, onAdd }: {
  name: string
  inStack: boolean
  visible: boolean
  ready?: boolean
  onVisible: (visible: boolean) => void
  onAdd: () => void
}) {
  const t = useT()
  const enabled = inStack && visible
  return <Button className="layer-panel__use-button" size="sm" variant={enabled ? 'primary' : 'secondary'} disabled={!ready}
    aria-pressed={enabled} aria-label={`${t('maps.activate', 'Use this map')} — ${name}`}
    onClick={() => { if (!inStack) onAdd(); onVisible(!enabled) }}>
    {enabled ? t('overlays.stopUsing', 'Stop using this map') : t('maps.activate', 'Use this map')}
  </Button>
}
