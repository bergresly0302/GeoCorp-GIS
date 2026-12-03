import { useEffect, useState } from 'react'
import { LAYER_SELECTION_EVENT, LAYER_SELECTION_KEY, readSelectedLayer } from '../../lib/layerSelection'

/** Shared, device-local most recently selected layer, including cross-tab updates. */
export function useSelectedLayer() {
  const [selected, setSelected] = useState(readSelectedLayer)
  useEffect(() => {
    const sync = () => setSelected(readSelectedLayer())
    const onStorage = (event: StorageEvent) => { if (event.key === LAYER_SELECTION_KEY || event.key === null) sync() }
    window.addEventListener(LAYER_SELECTION_EVENT, sync)
    window.addEventListener('storage', onStorage)
    sync()
    return () => { window.removeEventListener(LAYER_SELECTION_EVENT, sync); window.removeEventListener('storage', onStorage) }
  }, [])
  return selected
}
