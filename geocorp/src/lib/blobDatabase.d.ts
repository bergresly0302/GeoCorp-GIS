export interface BlobDatabase {
  query(sql: string, bindings?: (string | number | null)[]): Promise<unknown[][]>
  close(): Promise<void>
}
export function openBlobDatabase(blob: Blob): Promise<BlobDatabase>
export function configureBlobDatabaseWasm(bytes: Uint8Array): void
