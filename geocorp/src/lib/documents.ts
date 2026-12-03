import type { AttachedFile } from './types'

export const MAX_DOCUMENT_BYTES = 1024 * 1024
export const MAX_DOCUMENTS = 10
export const MAX_DOCUMENT_TOTAL = 3 * 1024 * 1024

/** Only stored base64 data is exportable; never fetch arbitrary external URLs. */
export function documentBytes(src: string): Uint8Array | null {
  const match = /^data:([^,]*);base64,([a-zA-Z0-9+/]*={0,2})$/.exec(src)
  if (!match || match[2].length % 4 !== 0) return null
  try {
    const binary = atob(match[2])
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
  } catch { return null }
}
export function documentTotalBytes(files: AttachedFile[]): number {
  return files.reduce((total, file) => total + (documentBytes(file.src)?.length ?? 0), 0)
}
export function readDocument(file: File): Promise<AttachedFile> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('read'))
    reader.onabort = () => reject(new Error('read'))
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : ''
      if (!documentBytes(src)) { reject(new Error('read')); return }
      resolve({ id: globalThis.crypto?.randomUUID?.() ?? `d-${Date.now()}-${Math.random().toString(36).slice(2)}`, name: file.name, src, kind: 'document', size: `${Math.ceil(file.size / 1024)} KB`, takenAt: new Date().toISOString() })
    }
    reader.readAsDataURL(file)
  })
}
/** ZIP-safe unique name; no absolute paths, traversal or control characters. */
export function safeDocumentName(name: string): string {
  return name.replace(/[\\/\x00-\x1f\x7f:*?"<>|]/g, '_').replace(/^\.+/, '').slice(0, 160) || 'document'
}
