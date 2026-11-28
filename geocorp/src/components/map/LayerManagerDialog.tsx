import { useState } from 'react'
import { ConfirmDialog, useToast } from '../ui/primitives'
import { useGuardedAction } from '../ui/PermissionGate'
import { useT } from '../../lib/i18n'
import { removeBasemap } from '../../lib/basemap'
import { getActiveRasterId, removeLayer, setActiveRasterId, type RasterLayer } from '../../lib/rasterLayers'
import { VectorOverlayManager } from './VectorOverlayManager'
import type { ManagedLayers } from './useManagedLayers'

export function LayerManagerDialog({ state, open, onClose, onImport }: { state: ManagedLayers; open: boolean; onClose: () => void; onImport: () => void }) {
  const t = useT()
  const toast = useToast()
  const guard = useGuardedAction()
  const [removing, setRemoving] = useState<{ type: 'vector'; id: string; name: string } | { type: 'raster'; layer: RasterLayer } | null>(null)
  return <>
    <VectorOverlayManager open={open && !removing} onClose={onClose} onImport={onImport} rasterActive={Boolean(state.activeLayer || state.displayedRasters.some((item) => item.visible && item.opacity > 0))}
      worldBaseVisible={state.worldBaseVisible} updateWorldBase={state.setWorldBaseVisible}
      overlays={state.vector.overlays} update={state.vector.update} rasterOverlays={state.raster.overlays} activeRasterId={state.activeLayer?.id}
      updateRaster={state.raster.update}
      activateRaster={state.activateRaster} layout={state.layout.items} patchLayout={state.layout.patch} moveLayout={state.layout.move}
      removeVector={(id, name) => guard('maps.delete', () => setRemoving({ type: 'vector', id, name }))}
      removeRaster={({ layer }) => guard('maps.delete', () => setRemoving({ type: 'raster', layer }))} />
    {removing && <ConfirmDialog open title={t('overlays.deleteConfirmTitle', 'Permanently delete this layer?')}
      body={removing.type === 'vector' ? t('maps.removeBody', '“{name}” will be deleted from this device. The built-in map stays available.').replace('{name}', removing.name)
        : (removing.layer.packageId ? t('raster.pair.removeBody', '“{name}” and its paired view will be deleted from this device.') : t('raster.removeBody', '“{name}” will be deleted from this device. The bundled demos and the vector map stay available.')).replace('{name}', removing.layer.name)}
      confirmLabel={t('overlays.deleteConfirmAction', 'Delete permanently')} onCancel={() => setRemoving(null)} onConfirm={() => guard('maps.delete', () => {
        const item = removing
        const removedActive = item.type === 'raster' && Boolean(state.activeLayer && (state.activeLayer.id === item.layer.id || (item.layer.packageId && state.activeLayer.packageId === item.layer.packageId)))
        const replacement = item.type === 'raster' && removedActive ? state.displayedRasters.find((entry) => entry.visible && entry.layer.id !== item.layer.id && (!item.layer.packageId || entry.layer.packageId !== item.layer.packageId))?.layer : undefined
        setRemoving(null)
        void (item.type === 'vector' ? removeBasemap(item.id) : removeLayer(item.layer.id)).then(() => {
          if (item.type === 'vector') state.forgetDeletedVector(item.id)
          else state.forgetDeletedRaster(item.layer.id)
          if (replacement && !getActiveRasterId()) setActiveRasterId(replacement.id)
          toast(t('raster.removed', 'Layer removed'), 'warning')
        }).catch(() => toast(t('raster.pair.removeFailed', 'Could not remove the map package'), 'error'))
      })} />}
  </>
}
