import { Button } from '../ui/primitives'
import { useT } from '../../lib/i18n'

/** One toggle controls activation; assigning a view is a separate choice. */
export function LayerRowControls({ name, enabled, ready = true, onToggle }: {
  name: string
  enabled: boolean
  ready?: boolean
  onToggle: () => void
}) {
  const t = useT()
  const label = enabled ? t('overlays.stopUsing', 'Stop using this map') : t('maps.activate', 'Use this map')
  return <div className="layer-row-actions">
    <Button className="layer-panel__use-button" size="sm" variant={enabled ? 'primary' : 'secondary'} disabled={!ready}
      aria-pressed={enabled} aria-label={`${label} — ${name}`} onClick={onToggle}>{label}</Button>
  </div>
}
