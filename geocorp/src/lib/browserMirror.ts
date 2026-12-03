/** Browser-side copies are independent of the local project volume. */
const DB_NAME = 'geocorp-project-browser-mirror-v1'
async function openMirror(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore('profiles', { keyPath: 'profileId' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('Browser database blocked'))
  })
}

type MirrorMetadata = { profileId: string; revision: number; savedAt: string }
function metadata(value: unknown): MirrorMetadata | null {
  if (!value || typeof value !== 'object') return null
  const copy = value as { profileId?: unknown; revision?: unknown; entries?: unknown; savedAt?: unknown }
  if (typeof copy.profileId !== 'string' || !/^[0-9a-f]{32}$/.test(copy.profileId) || !Number.isSafeInteger(copy.revision) || (copy.revision as number) < 0 || typeof copy.savedAt !== 'string' || !Number.isFinite(Date.parse(copy.savedAt)) || !copy.entries || typeof copy.entries !== 'object' || Array.isArray(copy.entries)) return null
  return { profileId: copy.profileId, revision: copy.revision as number, savedAt: copy.savedAt }
}

export async function listBrowserMirrors(): Promise<MirrorMetadata[]> {
  const db = await openMirror()
  try {
    return await new Promise((resolve, reject) => {
      const result: MirrorMetadata[] = []
      const tx = db.transaction('profiles', 'readonly')
      const request = tx.objectStore('profiles').openCursor()
      request.onsuccess = () => { const cursor = request.result; if (!cursor) return; const info = metadata(cursor.value); if (info) result.push(info); cursor.continue() }
      tx.oncomplete = () => resolve(result)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

export async function readBrowserMirror(profileId: string): Promise<MirrorMetadata & { entries: Record<string, string> }> {
  const db = await openMirror()
  try {
    const value = await new Promise<unknown>((resolve, reject) => {
      const transaction = db.transaction('profiles', 'readonly')
      const request = transaction.objectStore('profiles').get(profileId)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
      transaction.onabort = () => reject(transaction.error)
    })
    const info = metadata(value)
    if (!info || info.profileId !== profileId) throw new Error('No valid browser copy found')
    const entries = (value as { entries: Record<string, unknown> }).entries
    if (!Object.entries(entries).every(([key, item]) => key.startsWith('geocorp.') && key !== 'geocorp.session.v1' && typeof item === 'string')) throw new Error('Invalid browser entries')
    return { ...info, entries: entries as Record<string, string> }
  } finally { db.close() }
}
