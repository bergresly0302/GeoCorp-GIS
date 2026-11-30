import { useState } from 'react'
import { Button, ConfirmDialog, useToast } from '../ui/primitives'
import { useGuardedAction } from '../ui/PermissionGate'
import { useT } from '../../lib/i18n'
import { removeBasemap } from '../../lib/basemap'
import { removeLayer, type RasterLayer } from '../../lib/rasterLayers'
import { LayerRowControls } from './LayerRowControls'
import { useSelectedLayer } from './useSelectedLayer'
import { clearSelectedLayer } from '../../lib/layerSelection'
import { LayerImageryControls, LayerImageryLegend } from './LayerImageryControls'
import type { ManagedLayers } from './useManagedLayers'

/** Non-modal panel: overlay settings remain independent of background selection. */
export function LayerManagerDialog({ state, onImport, onZoom }: { state: ManagedLayers; onImport: () => void; onZoom?: (kind: 'raster' | 'vector', id: string) => void }) {
  const t = useT()
  const toast = useToast()
  const guard = useGuardedAction()
  const selectedLayer = useSelectedLayer()
  const [removing, setRemoving] = useState<{ type: 'vector'; id: string; name: string } | { type: 'raster'; layer: RasterLayer } | null>(null)
  const available = state.layout.items.filter((entry) => entry.inStack && (entry.kind === 'raster' ? state.raster.overlays.some((v) => v.layer.id === entry.id) : state.vector.overlays.some((v) => v.id === entry.id))).map((entry) => entry.key)
  return <>
    <aside id="map-layer-panel" className="layer-panel" aria-label={t('overlays.layersButton', 'Layers')} tabIndex={-1}>
      <div className="layer-panel__head">
        <strong>{t('overlays.layersButton', 'Layers')}</strong>
      </div>
      <div className="layer-panel__body stack-3">
        <LayerImageryLegend />
        <p className="t-xs t-subtle">{t('overlays.panelHelp', 'Choose an available view to switch the background immediately. Layer visibility and order are independent; opaque layers above it may hide the background.')}</p>
        {state.layout.items.map((entry) => {
          const raster = entry.kind === 'raster' ? state.raster.overlays.find((v) => v.layer.id === entry.id) : undefined
          const vector = entry.kind === 'vector' ? state.vector.overlays.find((v) => v.id === entry.id) : undefined
          if (!raster && !vector) return null
          const name = raster?.layer.name ?? vector!.name
          return <section key={entry.key} className="vector-overlay-row" aria-label={name}>
            <div className="vector-overlay-row__heading"><strong>{name}{raster?.layer.temporary && <span className="t-2xs t-subtle"> · {t('raster.temporaryBadge', 'Temporary — lost on reload')}</span>}</strong><div className="vector-overlay-row__order">
              <LayerRowControls name={name} inStack={entry.inStack} visible={raster?.visible ?? vector?.visible ?? false} selected={selectedLayer?.kind === entry.kind && selectedLayer.id === entry.id}
                onAdd={() => state.layout.patch(entry.key, { inStack: true })}
                onActivate={() => state.selectLayer(entry.kind, entry.id)}
                onVisible={(visible) => { if (raster) state.raster.update(entry.id, { visible, ...(visible ? { opacity: 1 } : {}) }); else state.vector.update(entry.id, { visible, ...(visible && vector?.opacity === 0 ? { opacity: 1 } : {}) }); if (!visible) clearSelectedLayer(entry.kind, entry.id) }} />
              <LayerImageryControls name={name} context={entry.key} layer={raster?.layer} layers={state.rasterLayers} activeId={state.activeId} />
              {onZoom && <Button size="sm" variant="secondary" aria-label={`${t('overlays.zoomToLayer', 'Zoom to layer')} — ${name}`} onClick={() => onZoom(entry.kind, entry.id)}>{t('overlays.zoomToLayer', 'Zoom to layer')}</Button>}
              <Button size="sm" variant="ghost" icon="arrowUp" aria-label={`${t('overlays.moveUp', 'Move layer up')} — ${name}`} disabled={!entry.inStack || available.indexOf(entry.key) === available.length - 1} onClick={() => state.layout.move(entry.key, 1, available)} />
              <Button size="sm" variant="ghost" icon="chevronDown" aria-label={`${t('overlays.moveDown', 'Move layer down')} — ${name}`} disabled={!entry.inStack || available.indexOf(entry.key) <= 0} onClick={() => state.layout.move(entry.key, -1, available)} />
              <Button size="sm" variant="ghost" icon="trash" aria-label={`${t('overlays.delete', 'Delete layer')} — ${name}`}
                onClick={() => guard('maps.delete', () => setRemoving(raster ? { type: 'raster', layer: raster.layer } : { type: 'vector', id: entry.id, name }))} />
            </div></div>
            <label className="vector-overlay-row__opacity"><span>{t('overlays.opacity', 'Opacity')} · {Math.round((raster?.opacity ?? vector?.opacity ?? 1) * 100)}%</span><input type="range" min="0" max="100" value={Math.round((raster?.opacity ?? vector?.opacity ?? 1) * 100)} onChange={(e) => raster ? state.raster.update(entry.id, { opacity: Number(e.target.value) / 100 }) : state.vector.update(entry.id, { opacity: Number(e.target.value) / 100 })} aria-label={`${t('overlays.opacity', 'Opacity')} — ${name}`} /></label>
            {vector && <><label className="vector-overlay-row__toggle">{t('overlays.color', 'Color')} <input type="color" aria-label={`${t('overlays.color', 'Color')} — ${name}`} value={entry.color} onChange={(e) => state.layout.patch(entry.key, { color: e.target.value })} /></label>
              <label className="vector-overlay-row__toggle"><input type="checkbox" checked={vector.labels} onChange={(e) => state.vector.update(entry.id, { labels: e.target.checked })} />{t('overlays.labels', 'Show name labels when available')}</label></>}
          </section>
        })}
        <Button variant="secondary" icon="upload" onClick={onImport}>{t('overlays.import', 'Import a map')}</Button>
      </div>
    </aside>
    {removing && <ConfirmDialog open title={removing.type === 'raster' && removing.layer.temporary ? t('raster.directRemoveTitle', 'Remove this session layer?') : removing.type === 'raster' && removing.layer.builtin ? t('overlays.removeBundledTitle', 'Remove bundled layer?') : t('overlays.deleteConfirmTitle', 'Permanently delete this layer?')}
      body={removing.type === 'vector' ? t('maps.removeBody', '“{name}” will be deleted from this device. The built-in map stays available.').replace('{name}', removing.name)
        : (removing.layer.temporary ? t('raster.directRemoveBody', '“{name}” will be removed from this session. The original file is not deleted.') : removing.layer.builtin ? t('overlays.removeBundledBody', '“{name}” will be removed from the layer list on this device. Its bundled file remains part of the app and may remain cached.') : removing.layer.packageId ? t('raster.pair.removeBody', '“{name}” and its paired view will be deleted from this device.') : t('raster.removeBody', '“{name}” will be deleted from this device. The bundled demos and the vector map stay available.')).replace('{name}', removing.layer.name)}
      confirmLabel={removing.type === 'raster' && (removing.layer.builtin || removing.layer.temporary) ? t('action.remove', 'Remove') : t('overlays.deleteConfirmAction', 'Delete permanently')} tone="danger" onCancel={() => setRemoving(null)} onConfirm={() => guard('maps.delete', () => {
        const item = removing
        setRemoving(null)
        void (item.type === 'vector' ? removeBasemap(item.id) : removeLayer(item.layer.id)).then(() => {
          if (item.type === 'vector') state.forgetDeletedVector(item.id)
          else state.forgetDeletedRaster(item.layer.id)
          toast(t('raster.removed', 'Layer removed'), 'warning')
        }).catch(() => toast(t('raster.pair.removeFailed', 'Could not remove the map package'), 'error'))
      })} />}
  </>
}
