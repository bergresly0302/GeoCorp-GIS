import { Button, Modal } from '../ui/primitives'
import { useT } from '../../lib/i18n'
import type { OverlaySetting, VectorOverlay } from '../../lib/vectorOverlays'
import type { RasterOverlay } from './useRasterOverlays'

interface Props {
  open: boolean
  onClose: () => void
  onImport: () => void
  rasterActive: boolean
  overlays: VectorOverlay[]
  update: (id: string, patch: Partial<Pick<OverlaySetting, 'visible' | 'opacity' | 'labels'>>) => void
  move: (id: string, delta: -1 | 1) => void
  rasterOverlays: RasterOverlay[]
  activeRasterId?: string
  updateRaster: (id: string, patch: Partial<Pick<OverlaySetting, 'visible' | 'opacity'>>) => void
  moveRaster: (id: string, delta: -1 | 1) => void
}

export function VectorOverlayManager({ open, onClose, onImport, rasterActive, overlays, update, move, rasterOverlays, activeRasterId, updateRaster, moveRaster }: Props) {
  const t = useT()
  return (
    <Modal open={open} onClose={onClose} title={t('overlays.stackTitle', 'Map overlays')}
      footer={<><Button variant="secondary" onClick={onImport}>{t('overlays.import', 'Import a map')}</Button><Button variant="primary" onClick={onClose}>{t('action.done', 'Done')}</Button></>}>
      <div className="stack-3">
        <p className="t-xs t-subtle" style={{ margin: 0, lineHeight: 1.6 }}>
          {t('overlays.stackDescription', 'The selected base raster is drawn first, then enabled raster layers in order, then vector layers in order. Switch the base in the map toolbar. Attribution for visible rasters is displayed on the map.')}
        </p>
        <h3 className="t-sm">{t('overlays.rasters', 'Raster overlays')}</h3>
        {rasterOverlays.map(({ layer, visible, opacity }, index) => (
          <section key={layer.id} className="vector-overlay-row" aria-label={layer.name}>
            <div className="vector-overlay-row__heading">
              <label className="vector-overlay-row__toggle"><input type="checkbox" checked={visible || layer.id === activeRasterId} disabled={layer.id === activeRasterId} onChange={(event) => updateRaster(layer.id, { visible: event.target.checked })} /><strong>{layer.name}</strong>{layer.id === activeRasterId && <span> · {t('overlays.base', 'Base')}</span>}</label>
              <div className="vector-overlay-row__order">
                <Button size="sm" variant="ghost" icon="arrowUp" aria-label={t('overlays.moveUp', 'Move layer up')} disabled={index === rasterOverlays.length - 1} onClick={() => moveRaster(layer.id, 1)} />
                <Button size="sm" variant="ghost" icon="chevronDown" aria-label={t('overlays.moveDown', 'Move layer down')} disabled={index === 0} onClick={() => moveRaster(layer.id, -1)} />
              </div>
            </div>
            <label className="vector-overlay-row__opacity"><span>{t('overlays.opacity', 'Opacity')} · {Math.round(opacity * 100)}%</span><input type="range" min="0" max="100" disabled={layer.id === activeRasterId} value={Math.round(opacity * 100)} onChange={(event) => updateRaster(layer.id, { opacity: Number(event.target.value) / 100 })} aria-label={`${t('overlays.opacity', 'Opacity')} — ${layer.name}`} /></label>
          </section>
        ))}
        <h3 className="t-sm">{t('overlays.title', 'Vector overlays')}</h3>
        <p className="t-xs t-subtle" style={{ margin: 0, lineHeight: 1.6 }}>
          {t('overlays.description', 'Show imported WGS84 GeoJSON or TopoJSON maps over the active raster map. Layers are drawn in the displayed order, from bottom to top. Road and building data must be imported; it is not supplied automatically.')}
        </p>
        {!rasterActive && <p className="t-xs t-subtle" role="note">{t('overlays.rasterRequired', 'Select a satellite or terrain raster layer to view these overlays.')}</p>}
        {!overlays.length && <p className="t-sm">{t('overlays.empty', 'No imported vector maps yet.')}</p>}
        {overlays.map((layer, index) => (
          <section key={layer.id} className="vector-overlay-row" aria-label={layer.name}>
            <div className="vector-overlay-row__heading">
              <label className="vector-overlay-row__toggle"><input type="checkbox" checked={layer.visible} onChange={(event) => update(layer.id, { visible: event.target.checked })} /><strong>{layer.name}</strong></label>
              <div className="vector-overlay-row__order">
                <Button size="sm" variant="ghost" icon="arrowUp" aria-label={t('overlays.moveUp', 'Move layer up')} title={t('overlays.moveUp', 'Move layer up')} disabled={index === overlays.length - 1} onClick={() => move(layer.id, 1)} />
                <Button size="sm" variant="ghost" icon="chevronDown" aria-label={t('overlays.moveDown', 'Move layer down')} title={t('overlays.moveDown', 'Move layer down')} disabled={index === 0} onClick={() => move(layer.id, -1)} />
              </div>
            </div>
            <label className="vector-overlay-row__opacity"><span>{t('overlays.opacity', 'Opacity')} · {Math.round(layer.opacity * 100)}%</span><input type="range" min="0" max="100" value={Math.round(layer.opacity * 100)} onChange={(event) => update(layer.id, { opacity: Number(event.target.value) / 100 })} aria-label={`${t('overlays.opacity', 'Opacity')} — ${layer.name}`} /></label>
            <label className="vector-overlay-row__toggle"><input type="checkbox" checked={layer.labels} onChange={(event) => update(layer.id, { labels: event.target.checked })} />{t('overlays.labels', 'Show name labels when available')}</label>
          </section>
        ))}
      </div>
    </Modal>
  )
}
