/**
 * Local photo store.
 *
 * Uploaded images are read into a data URL and kept with the record, so they are
 * available offline, survive a reload, and travel with an export. The size cap
 * keeps the record comfortably inside a browser storage quota; anything larger
 * is rejected with a message the UI shows verbatim.
 */
import type { AttachedFile } from './types'

export const MAX_PHOTOS = 12
export const MAX_PHOTO_BYTES = 2.5 * 1024 * 1024

const ACCEPTED = /^image\/(png|jpe?g|webp|gif|avif)$/

export type PhotoResult = { photo: AttachedFile } | { error: string }

export function fileToAttachment(file: File, position: number): Promise<PhotoResult> {
  return new Promise((resolve) => {
    if (!ACCEPTED.test(file.type)) {
      resolve({ error: `${file.type || 'unsupported type'} is not an image` })
      return
    }
    if (file.size > MAX_PHOTO_BYTES) {
      resolve({ error: `${Math.round(file.size / 1024 / 1024)} MB exceeds the 2.5 MB limit` })
      return
    }
    const reader = new FileReader()
    reader.onerror = () => resolve({ error: 'the file could not be read' })
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : ''
      if (!src.startsWith('data:image/')) {
        resolve({ error: 'the file is not a readable image' })
        return
      }
      resolve({
        photo: {
          id: `p-${Date.now()}-${position}-${Math.round(Math.random() * 1e4)}`,
          name: file.name,
          src,
          kind: 'photo',
          caption: file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' '),
          takenAt: new Date(file.lastModified || Date.now()).toISOString(),
          size: `${Math.max(1, Math.round(file.size / 1024))} KB`,
        },
      })
    }
    reader.readAsDataURL(file)
  })
}

/** Total bytes held by a record's photographs (data URLs are base64: 4/3 ratio). */
export function photoBytes(photos: AttachedFile[]): number {
  return photos.reduce((sum, p) => sum + (p.src.startsWith('data:') ? Math.round(p.src.length * 0.75) : 0), 0)
}
