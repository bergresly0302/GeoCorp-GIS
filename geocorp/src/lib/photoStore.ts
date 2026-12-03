/**
 * Local photo store.
 *
 * Uploaded images are read into a data URL, handed to the media store (see
 * lib/mediaStore.ts) and kept with the record in memory, so they are available
 * offline, survive a reload, and travel with an export. There is no limit on
 * the number of photos per company; the per-image cap keeps decoding safe and
 * bounds a single media write, and anything larger is rejected with a message
 * the UI shows verbatim.
 */
import type { AttachedFile } from './types'

export const MAX_PHOTO_BYTES = 2.5 * 1024 * 1024

const ACCEPTED = /^image\/(png|jpe?g|webp|gif|avif|bmp|x-bmp|x-ms-bmp)$/i
export const PHOTO_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp,image/x-bmp,image/x-ms-bmp,.bmp'
const bmpWithoutType = (file: File) => !file.type && /\.bmp$/i.test(file.name)

export type PhotoResult = { photo: AttachedFile } | { error: string; errorKey: string }

export function fileToAttachment(file: File, position: number): Promise<PhotoResult> {
  return new Promise((resolve) => {
    if (!ACCEPTED.test(file.type) && !bmpWithoutType(file)) {
      resolve({ error: 'unsupported format; use BMP, JPEG, PNG, WebP, GIF or AVIF', errorKey: 'photos.errorFormat' })
      return
    }
    if (!file.size) {
      resolve({ error: 'the image is empty', errorKey: 'photos.errorEmpty' })
      return
    }
    if (file.size > MAX_PHOTO_BYTES) {
      resolve({ error: 'the image exceeds the 2.5 MiB limit', errorKey: 'photos.errorSize' })
      return
    }
    const reader = new FileReader()
    reader.onerror = () => resolve({ error: 'the file could not be read', errorKey: 'photos.errorRead' })
    reader.onabort = () => resolve({ error: 'the file could not be read', errorKey: 'photos.errorRead' })
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : ''
      if (!src.startsWith('data:image/')) {
        resolve({ error: 'the file is not a readable image', errorKey: 'photos.errorRead' })
        return
      }
      const image = new Image()
      image.onerror = () => resolve({ error: 'the image is invalid or cannot be decoded by this browser', errorKey: 'photos.errorDecode' })
      image.onload = () => {
        if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 40_000_000) {
          resolve({ error: 'the image dimensions are invalid or exceed 40 megapixels', errorKey: 'photos.errorDimensions' })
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
      image.src = src
    }
    try { reader.readAsDataURL(bmpWithoutType(file) ? new Blob([file], { type: 'image/bmp' }) : file) }
    catch { resolve({ error: 'the file could not be read', errorKey: 'photos.errorRead' }) }
  })
}

/** Total bytes held by a record's photographs (data URLs are base64: 4/3 ratio). */
export function photoBytes(photos: AttachedFile[]): number {
  return photos.reduce((sum, p) => sum + (p.src.startsWith('data:') ? Math.round(p.src.length * 0.75) : 0), 0)
}
