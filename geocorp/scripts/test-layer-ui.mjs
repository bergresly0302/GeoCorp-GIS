// Guard the public surfaces against reintroducing removed layer-management UI.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const pages = ['src/pages/MapView.tsx', 'src/pages/Misc.tsx', 'src/pages/Dashboard.tsx', 'src/pages/CompanyDetail.tsx', 'src/components/map/ImageryPicker.tsx', 'src/components/map/TileMap.tsx', 'src/components/map/WorldMap.tsx']
const removedComponents = /\b(?:LayerManagerDialog|VectorOverlayManager|LayerRowControls|RasterVisibilityControls|BasemapToggle)\b/
for (const path of pages) {
  const source = await readFile(path, 'utf8')
  assert.doesNotMatch(source, removedComponents, `${path} must not mount layer controls`)
  assert.doesNotMatch(source, /\b(?:removeBasemap|removeLayer)\s*\(/, `${path} must not expose layer deletion`)
  assert.doesNotMatch(source, /\b(?:setActiveRasterId|setActiveBasemapId)\s*\(\s*null\s*\)/, `${path} must not expose layer clear controls`)
  assert.doesNotMatch(source, /overlays\.(?:showLayer|visible|layersButton|stackTitle|delete|removeFromStack|addToStack)/, `${path} must not expose layer-management labels`)
}
const offline = await readFile('src/pages/Misc.tsx', 'utf8')
assert.doesNotMatch(offline, /\b(?:removeBasemap|removeLayer|setRemovingRaster|setLayersOpen)\b/)
assert.match(offline, /importMbtiles/, 'map import remains available')
assert.match(offline, /exportRasterPackage/, 'map export remains available')
const map = await readFile('src/pages/MapView.tsx', 'utf8')
assert.match(map, /<TileMap/, 'map rendering remains available')
assert.match(map, /<WorldMap/, 'vector map rendering remains available')
console.log('Removed layer management controls are absent from map UI entry points.')
