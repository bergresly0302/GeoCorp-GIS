/**
 * Manual snapshot of localStorage records. This is not an automatic filesystem
 * database or a complete backup: IndexedDB, OPFS, caches and external assets are
 * separate. Raw values preserve even unknown/corrupt entries without parsing.
 */
export interface RecordSnapshot {
  format: 'geocorp-local-record-snapshot'
  version: 1
  createdAt: string
  entries: Record<string, string>
  excludes: string[]
}

const excludedKeys = new Set(['geocorp.session.v1'])

function readEntries(storage: Storage): Record<string, string> {
  const keys: string[] = []
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key && key.startsWith('geocorp.') && !excludedKeys.has(key)) keys.push(key)
  }
  keys.sort()
  const result: Record<string, string> = Object.create(null)
  for (const key of keys) {
    const value = storage.getItem(key)
    if (value === null) throw new Error('Storage changed during snapshot')
    result[key] = value
  }
  return result
}

/** Two consecutive reads help detect changes in another tab while collecting. */
export function createRecordSnapshot(storage: Storage, now = new Date()): RecordSnapshot {
  const first = readEntries(storage)
  const second = readEntries(storage)
  if (JSON.stringify(first) !== JSON.stringify(second)) throw new Error('Storage changed during snapshot')
  return {
    format: 'geocorp-local-record-snapshot', version: 1, createdAt: now.toISOString(), entries: first,
    excludes: ['Session tokens', 'IndexedDB and origin-private files, including imported maps', 'Caches, bundled and externally referenced assets'],
  }
}
