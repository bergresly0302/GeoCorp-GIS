import { useState } from 'react'
import { Button, ConfirmDialog, useToast } from '../ui/primitives'
import { useGuardedAction } from '../ui/PermissionGate'
import { useT } from '../../lib/i18n'
import { removeBasemap } from '../../lib/basemap'
import { removeLayer, type RasterLayer } from '../../lib/rasterLayers'
import { LayerRowControls } from './LayerRowControls'
import { clearSelectedLayer } from '../../lib/layerSelection'
import { LayerImageryControls, LayerImageryLegend } from './LayerImageryControls'
import type { ManagedLayers } from './useManagedLayers'

/** Non-modal panel for explicit layer activation and view assignment. */
export function LayerManagerDialog({ state, onImport, onZoom }: { state: ManagedLayers; onImport: () => void; onZoom?: (kind: 'raster' | 'vector', id: string) => void }) {
  const t = useT()
  const toast = useToast()
  const guard = useGuardedAction()
  const [removing, setRemoving] = useState<{ type: 'vector'; id: string; name: string } | { type: 'raster'; layer: RasterLayer } | null>(null)
  return <>
    <aside id="map-layer-panel" className="layer-panel" aria-label={t('overlays.layersButton', 'Layers')} tabIndex={-1}>
      <div className="layer-panel__head">
        <strong>{t('overlays.layersButton', 'Layers')}</strong>
      </div>
      <div className="layer-panel__body stack-3">
        <LayerImageryLegend />
        <p className="t-xs t-subtle">{t('overlays.viewHelp', 'Choose Satellite or Terrain for each layer, then use the toggle to enable it. The viewer shows only enabled layers assigned to its selected view.')}</p>
        {state.layout.items.map((entry) => {
          const raster = entry.kind === 'raster' ? state.raster.overlays.find((v) => v.layer.id === entry.id) : undefined
          const vector = entry.kind === 'vector' ? state.vector.overlays.find((v) => v.id === entry.id) : undefined
          if (!raster && !vector) return null
          const name = raster?.layer.name ?? vector!.name
          return <section key={entry.key} className="vector-overlay-row" aria-label={name}>
            <div className="vector-overlay-row__heading"><strong>{name}{raster?.layer.temporary && <span className="t-2xs t-subtle"> · {t('raster.temporaryBadge', 'Temporary — lost on reload')}</span>}</strong><div className="vector-overlay-row__order">
              <LayerRowControls name={name} enabled={state.views.layers[entry.key]?.enabled ?? false}
                onToggle={() => { const enabled = !state.views.layers[entry.key]?.enabled; state.views.setLayer(entry.key, { enabled }); if (enabled) { if (raster) state.raster.update(entry.id, { visible: true, opacity: 1 }); else state.vector.update(entry.id, { visible: true, ...(vector?.opacity === 0 ? { opacity: 1 } : {}) }); state.selectLayer(entry.kind, entry.id) } else clearSelectedLayer(entry.kind, entry.id) }} />
              <LayerImageryControls name={name} view={state.views.layers[entry.key]?.view ?? null} onSelect={(view) => state.views.setLayer(entry.key, { view })} />
              {onZoom && <Button size="sm" variant="secondary" aria-label={`${t('overlays.zoomToLayer', 'Zoom to layer')} — ${name}`} onClick={() => onZoom(entry.kind, entry.id)}>{t('overlays.zoomToLayer', 'Zoom to layer')}</Button>}
              {raster?.layer.source !== 'sidecar' && <Button size="sm" variant="ghost" icon="trash" aria-label={`${t('overlays.delete', 'Delete layer')} — ${name}`}
                onClick={() => guard('maps.delete', () => setRemoving(raster ? { type: 'raster', layer: raster.layer } : { type: 'vector', id: entry.id, name }))} />}
            </div></div>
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
