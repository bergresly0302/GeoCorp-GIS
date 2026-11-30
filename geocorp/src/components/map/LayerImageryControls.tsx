import { Icon } from '../ui/Icon'
import { useT } from '../../lib/i18n'
import { getActiveBackgroundContext, getActiveBackgroundKind, pickLayerForKind, setActiveRasterId, type BackgroundKind, type RasterLayer } from '../../lib/rasterLayers'

/** A row requests a real imagery background, preferring its paired view. */
export function LayerImageryControls({ name, layer, layers, activeId, context }: {
  name: string
  context: string
  layer?: RasterLayer
  layers: RasterLayer[]
  activeId: string | null
}) {
  const t = useT()
  const activeKind = getActiveBackgroundKind(activeId)
  const activeContext = getActiveBackgroundContext(activeId)
  const viewFor = (kind: BackgroundKind) =>
    (layer?.packageId ? layers.find((item) => item.packageId === layer.packageId && item.kind === kind) : undefined)
      ?? (layer?.kind === kind ? layer : undefined)
      ?? pickLayerForKind(layers, kind)
  return <div className="layer-panel__kind" role="group" aria-label={t('overlays.layerBackground', { name })}>
    {(['satellite', 'terrain'] as const).map((kind) => {
      const view = viewFor(kind)
      const selected = Boolean(view && activeId === view.id && activeKind === kind && activeContext === context)
      return <button key={kind} type="button" className="layer-panel__kind-button" data-kind={kind} aria-pressed={selected} disabled={!view}
        aria-label={t('overlays.layerKind', { kind: t(`imagery.${kind}`), name })}
        title={view ? t('overlays.backgroundSource', { name: view.name }, 'Background: {name}') : t('overlays.noBackgroundInstalled', 'No installed imagery of this type is available.')}
        onClick={() => { if (view) setActiveRasterId(view.id, kind, context) }}>
        <Icon name={kind === 'satellite' ? 'satellite' : 'terrain'} size={14} aria-hidden="true" />
        <span>{t(`imagery.${kind}`)}</span>
        {selected && <Icon name="check" size={13} className="layer-panel__kind-check" aria-hidden="true" />}
      </button>
    })}
    {activeContext === context && <span className="layer-panel__source t-2xs t-subtle" aria-live="polite">{t('overlays.backgroundSource', { name: layers.find((item) => item.id === activeId)?.name ?? '' }, 'Background: {name}')}</span>}
  </div>
}

/** Same visual key for both layer lists; selection is also conveyed by a check. */
export function LayerImageryLegend({ showTitle = true }: { showTitle?: boolean }) {
  const t = useT()
  return <div className="imagery-legend" aria-label={t('imagery.legendTitle', 'Imagery key')}>
    {showTitle && <strong>{t('imagery.legendTitle', 'Imagery key')}</strong>}
    <div className="imagery-legend__items">
      <span><span className="imagery-legend__swatch" data-kind="satellite"><Icon name="satellite" size={13} aria-hidden="true" /></span>{t('imagery.legendSatellite', 'Blue · satellite imagery')}</span>
      <span><span className="imagery-legend__swatch" data-kind="terrain"><Icon name="terrain" size={13} aria-hidden="true" /></span>{t('imagery.legendTerrain', 'Green · terrain / relief')}</span>
      <span><span className="imagery-legend__swatch" data-kind="layer"><Icon name="layers" size={13} aria-hidden="true" /></span>{t('imagery.legendLayer', 'Purple · show or hide a layer')}</span>
    </div>
    <span>{t('imagery.legendState', 'A check marks the selected background; grey means no matching imagery is installed.')}</span>
  </div>
}

