import type { DownloadRequest, DownloadResult } from '../api'
import type { Entity } from '../types'
import { isEntity, isRecord, isString, readCache, writeCache } from './browserCache'

export type DownloadEntry = Pick<DownloadResult, 'fileUrl' | 'stats'> & {
  downloadType: DownloadRequest['downloadType']
  templateName?: string
  createdAt: number
  queueSize?: number
}

export const historyLimit = 50
export const historyChanged = 'atlas:download-history'
let sessionDownloads: DownloadEntry[] | undefined

export const historyIsTemporary = () => sessionDownloads !== undefined

// Keep full route choices and enzyme display fields out of localStorage's small
// quota. Only read the snapshot of the export the user wants to restore.
function withQueues<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open('terpene-atlas-downloads', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('queues')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      try {
        const transaction = db.transaction('queues', mode)
        const request = action(transaction.objectStore('queues'))
        transaction.oncomplete = () => resolve(request.result)
        transaction.onabort = () => reject(transaction.error)
      } catch (error) {
        reject(error)
      } finally {
        db.close()
      }
    }
  })
}

export async function readExportQueue(entry: DownloadEntry): Promise<Entity[]> {
  const items: unknown = await withQueues('readonly', store => store.get(entry.fileUrl))
  if (!Array.isArray(items) || !items.length || items.length !== entry.queueSize ||
    !items.every(item => isEntity(item) && (item.kind === 'enzyme' || (item.kind === 'pathway' && item.pathway)))) {
    throw new Error('Invalid export queue')
  }
  return items
}

export function readDownloads() {
  if (sessionDownloads) return sessionDownloads
  return readCache<DownloadEntry[]>('downloadHistory', [], (value): value is DownloadEntry[] =>
    Array.isArray(value) && value.every(entry =>
      isRecord(entry) && (entry.downloadType === 'enzyme' || entry.downloadType === 'pathway')
      && isString(entry.fileUrl) && /^\/api\/v1\/downloads\/[\w-]+\.\w+$/.test(entry.fileUrl)
      && (entry.templateName === undefined || isString(entry.templateName))
      && (entry.queueSize === undefined || typeof entry.queueSize === 'number')
      && typeof entry.createdAt === 'number' && Number.isFinite(entry.createdAt)
      && isRecord(entry.stats) && Object.values(entry.stats).every(n => typeof n === 'number')))
}

export function saveDownloads(entries: DownloadEntry[]) {
  const retained = new Set(entries.map(entry => entry.fileUrl))
  const removed = readDownloads().filter(entry => entry.queueSize && !retained.has(entry.fileUrl))
  sessionDownloads = writeCache('downloadHistory', entries) ? undefined : entries
  if (removed.length && !sessionDownloads) {
    void withQueues('readwrite', store => {
      for (const entry of removed) store.delete(entry.fileUrl)
      return store.count()
    }).catch(() => console.warn('Could not remove saved export queues.'))
  }
  window.dispatchEvent(new Event(historyChanged))
}

export async function recordDownload(request: DownloadRequest, result: DownloadResult, queue: Entity[], templateName?: string) {
  const { fileUrl, stats } = result
  const entry: DownloadEntry = { downloadType: request.downloadType, templateName, fileUrl, stats, createdAt: Date.now() }
  try {
    await withQueues('readwrite', store => store.put(queue, fileUrl))
    entry.queueSize = queue.length
  } catch {
    // A storage failure must never prevent the browser downloading the file.
    console.warn('Could not save this export queue.')
  }
  saveDownloads([entry, ...readDownloads().filter(item => item.fileUrl !== fileUrl)].slice(0, historyLimit))
}
