import { useEffect, useRef, useState } from 'react'
import { useT } from '../../lib/i18n'
import { getBackgroundSources, RASTER_EVENT, RASTER_REVISION_KEY, setBackgroundSource, type BackgroundKind, type RasterLayer } from '../../lib/rasterLayers'

/** Select sources independently of the active background and overlay settings. */
export function BackgroundSourceSelectors({ layers }: { layers: RasterLayer[] }) {
  const t = useT()
  const [sources, setSources] = useState(getBackgroundSources)
  const current = useRef(sources)
  const [error, setError] = useState(false)
  useEffect(() => {
    const sync = () => {
      const next = getBackgroundSources()
      if (next.satellite !== current.current.satellite || next.terrain !== current.current.terrain) {
        current.current = next
        setSources(next)
      }
    }
    const storage = (event: StorageEvent) => { if (event.key === RASTER_REVISION_KEY || event.key === null) sync() }
    window.addEventListener(RASTER_EVENT, sync)
    window.addEventListener('storage', storage)
    return () => { window.removeEventListener(RASTER_EVENT, sync); window.removeEventListener('storage', storage) }
  }, [])
  const select = (kind: BackgroundKind, label: string) => {
    const value = sources[kind] ?? ''
    const missing = value && !layers.some((layer) => layer.id === value)
    return <label className="stack-1 t-xs" style={{ minWidth: 180, flex: '1 1 220px' }}>
      <span>{label}</span>
      <select className="select" value={value} aria-label={label} onChange={(event) => {
        try { setError(!setBackgroundSource(kind, event.target.value || null)) }
        catch { setError(true) }
      }}>
        <option value="">{t('raster.sourceAuto', 'Automatic (paired or built-in)')}</option>
        {missing && <option value={value}>{t('raster.sourceUnavailable', 'Saved source unavailable')}</option>}
        {layers.map((layer) => <option key={layer.id} value={layer.id}>{layer.name}{layer.temporary ? ` — ${t('raster.temporaryBadge', 'Temporary — lost on reload')}` : ''}</option>)}
      </select>
    </label>
  }
  return <div className="stack-2">
    <p className="t-xs t-subtle" style={{ margin: 0 }}>{t('raster.sourceHelp', 'Choose which raster layer each background button uses. Then select Satellite or Terrain on the map. This does not change overlays or convert the data.')}</p>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--sp-3)' }}>
      {select('satellite', t('raster.satelliteSource', 'Satellite source'))}
      {select('terrain', t('raster.terrainSource', 'Terrain source'))}
    </div>
    {error && <p role="alert" className="t-xs">{t('raster.sourceSaveFailed', 'Could not save the background source on this device.')}</p>}
  </div>
}
