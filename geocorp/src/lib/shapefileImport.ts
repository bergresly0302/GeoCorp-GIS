import { crc32 } from './zip'
import proj4 from 'proj4'
import type { FeatureCollection, Geometry } from 'geojson'

// This importer is intentionally bounded: it currently materializes geometry
// and attributes in memory and is not a streaming or large-dataset importer.
const MAX_ARCHIVE = 64 * 1024 * 1024
const MAX_EXPANDED = 128 * 1024 * 1024
const MAX_ENTRIES = 64
interface Entry { name: string; method: number; size: number; compressed: number; offset: number; crc: number; flags: number }

/** Read only a small, ordinary ZIP, rejecting ZIP64, encryption and bombs. */
async function unpack(file: File): Promise<Map<string, Uint8Array>> {
  if (file.size > MAX_ARCHIVE) throw new Error('Shapefile ZIP exceeds the 64 MiB in-memory import limit.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const ensure = (offset: number, size: number) => { if (offset < 0 || size < 0 || offset + size > bytes.length) throw new Error('Truncated ZIP archive') }
  let end = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (data.getUint32(i, true) === 0x06054b50 && i + 22 + data.getUint16(i + 20, true) === bytes.length) { end = i; break }
  }
  if (end < 0) throw new Error('Not a valid ZIP archive')
  const count = data.getUint16(end + 10, true), offset = data.getUint32(end + 16, true), directorySize = data.getUint32(end + 12, true)
  if (data.getUint16(end + 4, true) || data.getUint16(end + 6, true) || data.getUint16(end + 8, true) !== count || count > MAX_ENTRIES || offset + directorySize !== end) throw new Error('Multi-disk, ZIP64 or oversized ZIP archives are not supported')
  let pointer = offset, total = 0
  const entries: Entry[] = [], seen = new Set<string>()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  for (let i = 0; i < count; i++) {
    ensure(pointer, 46)
    if (data.getUint32(pointer, true) !== 0x02014b50) throw new Error('Invalid ZIP directory')
    const flags = data.getUint16(pointer + 8, true), method = data.getUint16(pointer + 10, true)
    const compressed = data.getUint32(pointer + 20, true), size = data.getUint32(pointer + 24, true)
    const nl = data.getUint16(pointer + 28, true), extra = data.getUint16(pointer + 30, true), comment = data.getUint16(pointer + 32, true)
    ensure(pointer + 46, nl + extra + comment)
    const name = decoder.decode(bytes.subarray(pointer + 46, pointer + 46 + nl))
    if (!name || name.includes('\\') || name.startsWith('/') || name.split('/').some((part) => part === '..') || seen.has(name.toLowerCase())) throw new Error('Unsafe or duplicate ZIP entry name')
    seen.add(name.toLowerCase())
    if ((flags & 1) || ![0, 8].includes(method) || compressed === 0xffffffff || size === 0xffffffff) throw new Error('Encrypted, ZIP64 or unsupported ZIP entries')
    total += size
    if (total > MAX_EXPANDED) throw new Error('Shapefile ZIP exceeds the 128 MiB expanded limit.')
    entries.push({ name, method, size, compressed, offset: data.getUint32(pointer + 42, true), crc: data.getUint32(pointer + 16, true), flags })
    pointer += 46 + nl + extra + comment
  }
  if (pointer !== end) throw new Error('Invalid ZIP directory length')
  const shapeEntries = entries.filter((item) => /\.shp$/i.test(item.name) && !item.name.startsWith('__MACOSX/'))
  if (shapeEntries.length !== 1) throw new Error('ZIP must contain exactly one shapefile layer.')
  const stem = shapeEntries[0].name.slice(0, -4).toLowerCase()
  const wanted = entries.filter((e) => ['.shp', '.dbf', '.prj', '.cpg'].some((ext) => e.name.toLowerCase() === stem + ext))
  for (const ext of ['.shp', '.dbf', '.prj']) if (!wanted.some((e) => e.name.toLowerCase() === stem + ext)) throw new Error(`Shapefile ZIP must include matching ${ext} file.`)
  const output = new Map<string, Uint8Array>()
  for (const entry of wanted) {
    ensure(entry.offset, 30)
    if (data.getUint32(entry.offset, true) !== 0x04034b50 || data.getUint16(entry.offset + 6, true) !== entry.flags || data.getUint16(entry.offset + 8, true) !== entry.method) throw new Error('Invalid ZIP local header')
    const start = entry.offset + 30 + data.getUint16(entry.offset + 26, true) + data.getUint16(entry.offset + 28, true)
    ensure(start, entry.compressed)
    if (start + entry.compressed > offset) throw new Error('Invalid ZIP data range')
    const raw = bytes.slice(start, start + entry.compressed)
    let contents: Uint8Array
    if (entry.method === 0) contents = raw
    else {
      // Enforce the limit while decoding, not merely on attacker-controlled headers.
      const reader = new Blob([raw.buffer]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
      const chunks: Uint8Array[] = []
      let length = 0
      try {
        while (true) {
          const { value, done } = await reader.read(); if (done) break
          length += value.length
          if (length > entry.size || length > MAX_EXPANDED) { await reader.cancel(); throw new Error('ZIP entry exceeds its declared size') }
          chunks.push(value)
        }
      } finally { reader.releaseLock() }
      contents = new Uint8Array(length); let at = 0
      for (const chunk of chunks) { contents.set(chunk, at); at += chunk.length }
    }
    if (contents.length !== entry.size || crc32(contents) !== entry.crc) throw new Error('ZIP entry failed size or CRC verification')
    output.set(entry.name.toLowerCase().slice(stem.length), contents)
  }
  return output
}

/** Accept one zipped WGS84 shapefile, retaining its attributes and original ZIP. */
export async function readShapefileZip(file: File): Promise<FeatureCollection<Geometry>> {
  const files = await unpack(file)
  const wkt = new TextDecoder('utf-8', { fatal: true }).decode(files.get('.prj')!).trim()
  let projection: { oProj: unknown }
  try { projection = proj4(wkt) as unknown as { oProj: unknown } } catch { throw new Error('Invalid or unsupported shapefile projection') }
  // Restrict to WGS84 longitude/latitude; never guess missing datums, units or
  // transformations. For anything else require explicit external conversion.
  const p = projection.oProj as unknown as { projName?: string; datumCode?: string; a?: number; rf?: number; axis?: string; from_greenwich?: number; to_meter?: number; datum_params?: Array<string | number>; nadgrids?: unknown }
  if (p.projName !== 'longlat' || p.datumCode?.toLowerCase() !== 'wgs84' || p.a !== 6378137 || Math.abs((p.rf ?? 0) - 298.257223563) > 1e-8 || p.nadgrids || p.datum_params?.some((value) => !Number.isFinite(Number(value)) || Number(value) !== 0) || Math.abs((p.to_meter ?? 0) - 111319.4907932736) > 0.001 || (p.axis && p.axis !== 'enu') || p.from_greenwich) throw new Error('Only WGS84 longitude/latitude shapefiles are supported. Reproject this layer to EPSG:4326 first.')
  const { parseShp, parseDbf, combine } = await import('shpjs')
  const shp = files.get('.shp')!, dbf = files.get('.dbf')!, cpg = files.get('.cpg')
  const geometries = parseShp(shp.buffer as ArrayBuffer)
  const properties = parseDbf(dbf.buffer as ArrayBuffer, (cpg?.buffer ?? new TextEncoder().encode('UTF-8').buffer) as ArrayBuffer)
  if (geometries.length !== properties.length) throw new Error('Shapefile geometry and attribute counts do not match')
  const fc = combine([geometries, properties]) as FeatureCollection<Geometry>
  const check = (value: unknown): void => {
    if (!Array.isArray(value)) throw new Error('Invalid shapefile coordinates')
    if (value.length >= 2 && typeof value[0] === 'number' && typeof value[1] === 'number') {
      if (!Number.isFinite(value[0]) || !Number.isFinite(value[1]) || Math.abs(value[0]) > 180 || Math.abs(value[1]) > 90) throw new Error('Shapefile coordinates are outside WGS84 bounds')
    } else value.forEach(check)
  }
  for (const feature of fc.features) {
    const geometry = feature.geometry
    if (!geometry) continue
    if (geometry.type === 'GeometryCollection') geometry.geometries.forEach((item) => { if (item.type !== 'GeometryCollection') check(item.coordinates) })
    else check(geometry.coordinates)
  }
  return fc
}
