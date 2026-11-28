import { Button, Modal } from '../ui/primitives'
import { useT } from '../../lib/i18n'
import type { OverlaySetting, VectorOverlay } from '../../lib/vectorOverlays'
import type { RasterOverlay } from './useRasterOverlays'

interface Props {
  open: boolean
  onClose: () => void
  onImport: () => void
  rasterActive: boolean
  worldBaseVisible: boolean
  updateWorldBase: (visible: boolean) => void
  overlays: VectorOverlay[]
  update: (id: string, patch: Partial<Pick<OverlaySetting, 'visible' | 'opacity' | 'labels'>>) => void
  move: (id: string, delta: -1 | 1) => void
  rasterOverlays: RasterOverlay[]
  activeRasterId?: string
  updateRaster: (id: string, patch: Partial<Pick<OverlaySetting, 'visible' | 'opacity'>>) => void
  moveRaster: (id: string, delta: -1 | 1) => void
  removeVector: (id: string, name: string) => void
  removeRaster: (overlay: RasterOverlay) => void
}

export function VectorOverlayManager({ open, onClose, onImport, rasterActive, worldBaseVisible, updateWorldBase, overlays, update, move, rasterOverlays, activeRasterId, updateRaster, moveRaster, removeVector, removeRaster }: Props) {
  const t = useT()
  const orderedRasters = [...rasterOverlays.filter((item) => item.layer.id === activeRasterId), ...rasterOverlays.filter((item) => item.layer.id !== activeRasterId)]
  const baseOffset = activeRasterId && orderedRasters[0]?.layer.id === activeRasterId ? 1 : 0
  return (
    <Modal open={open} onClose={onClose} title={t('overlays.stackTitle', 'Map overlays')}
      footer={<><Button variant="secondary" onClick={onImport}>{t('overlays.import', 'Import a map')}</Button><Button variant="primary" onClick={onClose}>{t('action.done', 'Done')}</Button></>}>
      <div className="stack-3">
        <p className="t-xs t-subtle" style={{ margin: 0, lineHeight: 1.6 }}>
          {t('overlays.stackDescription', 'The selected base raster is drawn first, then enabled raster layers in order, then vector layers in order. Switch the base in the map toolbar. Attribution for visible rasters is displayed on the map.')}
        </p>
        {!rasterActive && <section className="vector-overlay-row">
          <label className="vector-overlay-row__toggle"><input type="checkbox" checked={worldBaseVisible} onChange={(event) => updateWorldBase(event.target.checked)} /><strong>{t('raster.vector', 'Vector — Natural Earth')}</strong> · {t('overlays.base', 'Base')}</label>
          <span className="t-2xs t-subtle">{t('overlays.bundledNotice', 'Bundled layer: can be hidden but not deleted.')}</span>
        </section>}
        <h3 className="t-sm">{t('overlays.rasters', 'Raster overlays')}</h3>
        {orderedRasters.map(({ layer, visible, opacity }, index) => (
          <section key={layer.id} className="vector-overlay-row" aria-label={layer.name}>
            <div className="vector-overlay-row__heading">
              <label className="vector-overlay-row__toggle"><input type="checkbox" checked={visible} onChange={(event) => updateRaster(layer.id, { visible: event.target.checked })} /><strong>{layer.name}</strong>{layer.id === activeRasterId && <span> · {t('overlays.base', 'Base')}</span>}</label>
              <div className="vector-overlay-row__order">
                <Button size="sm" variant="ghost" icon="arrowUp" aria-label={`${t('overlays.moveUp', 'Move layer up')} — ${layer.name}`} disabled={layer.id === activeRasterId || index === orderedRasters.length - 1} onClick={() => moveRaster(layer.id, 1)} />
                <Button size="sm" variant="ghost" icon="chevronDown" aria-label={`${t('overlays.moveDown', 'Move layer down')} — ${layer.name}`} disabled={layer.id === activeRasterId || index <= baseOffset} onClick={() => moveRaster(layer.id, -1)} />
                {!layer.builtin && <Button size="sm" variant="ghost" icon="trash" aria-label={`${t('action.remove')} — ${layer.name}`} onClick={() => removeRaster({ layer, visible, opacity })} />}
              </div>
            </div>
            {layer.builtin && <span className="t-2xs t-subtle">{t('overlays.bundledNotice', 'Bundled layer: can be hidden but not deleted.')}</span>}
            <label className="vector-overlay-row__opacity"><span>{t('overlays.opacity', 'Opacity')} · {Math.round(opacity * 100)}%</span><input type="range" min="0" max="100" value={Math.round(opacity * 100)} onChange={(event) => updateRaster(layer.id, { opacity: Number(event.target.value) / 100 })} aria-label={`${t('overlays.opacity', 'Opacity')} — ${layer.name}`} /></label>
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
                <Button size="sm" variant="ghost" icon="trash" aria-label={`${t('action.remove')} — ${layer.name}`} onClick={() => removeVector(layer.id, layer.name)} />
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
