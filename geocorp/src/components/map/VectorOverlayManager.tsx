import { Button, Modal } from '../ui/primitives'
import { useT } from '../../lib/i18n'
import type { OverlaySetting, VectorOverlay } from '../../lib/vectorOverlays'
import type { RasterOverlay } from './useRasterOverlays'
import type { StackLayoutItem } from './useStackLayout'
import type { MapTarget, TargetSettings } from './useMapTargets'

interface Props {
  open: boolean
  onClose: () => void
  onImport: () => void
  rasterActive: boolean
  worldBaseVisible: boolean
  updateWorldBase: (visible: boolean) => void
  overlays: VectorOverlay[]
  update: (id: string, patch: Partial<Pick<OverlaySetting, 'visible' | 'opacity' | 'labels'>>) => void
  rasterOverlays: RasterOverlay[]
  activeRasterId?: string
  updateRaster: (id: string, patch: Partial<Pick<OverlaySetting, 'visible' | 'opacity'>>) => void
  activateRaster: (id: string) => void
  removeVector: (id: string, name: string) => void
  removeRaster: (overlay: RasterOverlay) => void
  layout: StackLayoutItem[]
  patchLayout: (key: string, patch: Partial<Pick<StackLayoutItem, 'inStack' | 'color'>>) => void
  moveLayout: (key: string, delta: -1 | 1, available: string[], baseKey?: string) => void
  targets: TargetSettings
  assignTarget: (key: string, target: MapTarget, enabled: boolean) => void
  sourceFor: (target: MapTarget) => { id: string } | null
  chooseSource: (target: MapTarget, id: string) => void
}

export function VectorOverlayManager({ open, onClose, onImport, rasterActive, worldBaseVisible, updateWorldBase, overlays, update, rasterOverlays, activeRasterId, updateRaster, activateRaster, removeVector, removeRaster, layout, patchLayout, moveLayout, targets, assignTarget, sourceFor, chooseSource }: Props) {
  const t = useT()
  const known = layout.flatMap((entry) => {
    const raster = entry.kind === 'raster' ? rasterOverlays.find((v) => v.layer.id === entry.id) : undefined
    const vector = entry.kind === 'vector' ? overlays.find((v) => v.id === entry.id) : undefined
    return raster || vector ? [{ entry, raster, vector, name: raster?.layer.name ?? vector!.name }] : []
  })
  const stacked = known.filter((v) => v.entry.inStack)
  const baseKey = activeRasterId ? `raster:${activeRasterId}` : undefined
  const available = stacked.map((v) => v.entry.key)
  const movable = stacked.filter((v) => v.entry.key !== baseKey)
  const display = [...stacked.filter((v) => v.entry.key === baseKey), ...movable]
  const unstacked = known.filter((v) => !v.entry.inStack)
  return <Modal open={open} onClose={onClose} title={t('overlays.stackTitle', 'Map overlays')}
    footer={<><Button variant="secondary" onClick={onImport}>{t('overlays.import', 'Import a map')}</Button><Button variant="primary" onClick={onClose}>{t('action.done', 'Done')}</Button></>}>
    <div className="stack-3">
      <p className="t-xs t-subtle" style={{ margin: 0, lineHeight: 1.6 }}>{t('overlays.targetHelp', 'Choose a raster source for each map control. Assign each layer to Satellite, Terrain, both, or neither. A layer appears only when it is visible and at least one assigned map control is on. Layers are drawn bottom to top; × removes from the stack, while the trash button deletes stored data.')}</p>
      <div className="layer-sources">
        {(['satellite', 'terrain'] as const).map((target) => <label key={target} className="field">
          <span className="field__label">{target === 'satellite' ? t('overlays.satelliteSource', 'Satellite source') : t('overlays.terrainSource', 'Terrain source')}</span>
          <select className="select" value={rasterOverlays.some(({ layer }) => layer.id === targets.sources[target]) ? targets.sources[target]! : ''} onChange={(e) => { if (e.target.value) chooseSource(target, e.target.value) }}>
            <option value="" disabled>{sourceFor(target) ? `${t('overlays.automaticSource', 'Automatic')} — ${rasterOverlays.find(({ layer }) => layer.id === sourceFor(target)?.id)?.layer.name ?? ''}` : t('overlays.noSource', 'No source selected')}</option>
            {rasterOverlays.map(({ layer }) => <option key={layer.id} value={layer.id}>{layer.name}</option>)}
          </select>
        </label>)}
      </div>
      {!rasterActive && <section className="vector-overlay-row"><label className="vector-overlay-row__toggle"><input type="checkbox" checked={worldBaseVisible} onChange={(e) => updateWorldBase(e.target.checked)} /><strong>{t('raster.vector', 'Vector — Natural Earth')}</strong> · {t('overlays.base', 'Base')}</label><span className="t-2xs t-subtle">{t('overlays.bundledNotice', 'Bundled layer: can be hidden but not deleted.')}</span></section>}
      {display.map(({ entry, raster, vector, name }) => {
        const index = movable.findIndex((v) => v.entry.key === entry.key)
        const selectedBase = entry.key === baseKey
        return <section key={entry.key} className="vector-overlay-row" aria-label={name}>
          <div className="vector-overlay-row__heading">
            <label className="vector-overlay-row__toggle"><input type="checkbox" checked={raster?.visible ?? vector?.visible ?? false} onChange={(e) => raster ? updateRaster(entry.id, { visible: e.target.checked }) : update(entry.id, { visible: e.target.checked })} /><strong>{name}</strong>{selectedBase && <span> · {t('overlays.base', 'Base')}</span>}</label>
            <div className="vector-overlay-row__order">
              <Button size="sm" variant="ghost" icon="arrowUp" aria-label={`${t('overlays.moveUp', 'Move layer up')} — ${name}`} disabled={selectedBase || index === movable.length - 1} onClick={() => moveLayout(entry.key, 1, available, baseKey)} />
              <Button size="sm" variant="ghost" icon="chevronDown" aria-label={`${t('overlays.moveDown', 'Move layer down')} — ${name}`} disabled={selectedBase || index === 0} onClick={() => moveLayout(entry.key, -1, available, baseKey)} />
              <Button size="sm" variant="ghost" icon="x" aria-label={`${t('overlays.removeFromStack', 'Remove from stack')} — ${name}`} onClick={() => patchLayout(entry.key, { inStack: false })} />
              {(!raster || !raster.layer.builtin) && <Button size="sm" variant="ghost" icon="trash" aria-label={`${t('overlays.delete', 'Delete layer')} — ${name}`} onClick={() => raster ? removeRaster(raster) : removeVector(entry.id, name)} />}
            </div>
          </div>
          <fieldset className="layer-targets"><legend>{t('overlays.showIn', 'Show in')}</legend>
            {(['satellite', 'terrain'] as const).map((target) => <label key={target}><input type="checkbox" checked={targets.assignments[entry.key]?.[target] ?? true} onChange={(e) => assignTarget(entry.key, target, e.target.checked)} aria-label={`${t('overlays.showIn', 'Show in')} ${target === 'satellite' ? t('imagery.satellite', 'Satellite') : t('imagery.terrain', 'Terrain')} — ${name}`} /> {target === 'satellite' ? t('imagery.satellite', 'Satellite') : t('imagery.terrain', 'Terrain')}</label>)}
          </fieldset>
          {raster && <Button size="sm" variant="ghost" onClick={() => activateRaster(entry.id)}>{t('overlays.activateRaster', 'Use as raster base')}</Button>}
          <label className="vector-overlay-row__opacity"><span>{t('overlays.opacity', 'Opacity')} · {Math.round((raster?.opacity ?? vector?.opacity ?? 1) * 100)}%</span><input type="range" min="0" max="100" value={Math.round((raster?.opacity ?? vector?.opacity ?? 1) * 100)} onChange={(e) => raster ? updateRaster(entry.id, { opacity: Number(e.target.value) / 100 }) : update(entry.id, { opacity: Number(e.target.value) / 100 })} aria-label={`${t('overlays.opacity', 'Opacity')} — ${name}`} /></label>
          {vector && <><label className="vector-overlay-row__toggle">{t('overlays.color', 'Color')} <input type="color" aria-label={`${t('overlays.color', 'Color')} — ${name}`} value={entry.color} onChange={(e) => patchLayout(entry.key, { color: e.target.value })} /></label>
            <label className="vector-overlay-row__toggle"><input type="checkbox" checked={vector.labels} onChange={(e) => update(entry.id, { labels: e.target.checked })} />{t('overlays.labels', 'Show name labels when available')}</label></>}
          {raster?.layer.builtin && <span className="t-2xs t-subtle">{t('overlays.bundledNotice', 'Bundled layer: can be hidden but not deleted.')}</span>}
        </section>
      })}
      {unstacked.length > 0 && <><h3 className="t-sm">{t('overlays.available', 'Stored layers not in the stack')}</h3>{unstacked.map(({ entry, name, raster }) => <div className="row-between" key={entry.key}><span className="t-sm">{name}</span><div className="row"><Button size="sm" variant="secondary" onClick={() => patchLayout(entry.key, { inStack: true })}>{t('overlays.addToStack', 'Add to stack')}</Button>{(!raster || !raster.layer.builtin) && <Button size="sm" variant="ghost" icon="trash" aria-label={`${t('overlays.delete', 'Delete layer')} — ${name}`} onClick={() => raster ? removeRaster(raster) : removeVector(entry.id, name)} />}</div></div>)}</>}
    </div>
  </Modal>
}
