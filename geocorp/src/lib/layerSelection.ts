import { readLayerPreference, writeLayerPreference } from './rasterLayers'

export type SelectedLayerRequest = { kind: 'raster' | 'vector'; id: string; token: string }
export const LAYER_SELECTION_KEY = 'geocorp.map.selected-layer.v1'
export const LAYER_SELECTION_EVENT = 'geocorp:layer-selected'

/** Request a focus for an explicit Use this map action without changing the background. */
export function readSelectedLayer(): SelectedLayerRequest | null {
  try {
    const value = JSON.parse(readLayerPreference(LAYER_SELECTION_KEY) || 'null')
    return value && (value.kind === 'raster' || value.kind === 'vector') && typeof value.id === 'string' && value.id && typeof value.token === 'string' && value.token ? value : null
  } catch { return null }
}
export function selectLayerForViewer(kind: 'raster' | 'vector', id: string) {
  const request: SelectedLayerRequest = { kind, id, token: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}` }
  writeLayerPreference(LAYER_SELECTION_KEY, JSON.stringify(request))
  window.dispatchEvent(new Event(LAYER_SELECTION_EVENT))
}
export function clearSelectedLayer(kind: 'raster' | 'vector', id: string) {
  const current = readSelectedLayer()
  if (current?.kind !== kind || current.id !== id) return
  writeLayerPreference(LAYER_SELECTION_KEY, null)
  window.dispatchEvent(new Event(LAYER_SELECTION_EVENT))
}
