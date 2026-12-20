import type { DownloadManifest, PersistedJobState } from '../types/download';

export interface CachedDocumentRecord {
  key: string; // `${dosyaId}:${evrakId}`
  dosyaId: string;
  evrakId: string;
  fileName: string;
  extension: string;
  contentType?: string;
  sha256?: string;
  bytes: ArrayBuffer;
  savedAt: string;
}

export interface CacheStorage {
  putDocument(record: CachedDocumentRecord): Promise<void>;
  getDocument(dosyaId: string, evrakId: string): Promise<CachedDocumentRecord | undefined>;
  getCaseDocuments(dosyaId: string): Promise<CachedDocumentRecord[]>;
  hasDocument(dosyaId: string, evrakId: string): Promise<boolean>;
  clearCaseDocuments(dosyaId: string): Promise<void>;
  saveJobState(state: PersistedJobState): Promise<void>;
  getJobState(dosyaId: string): Promise<PersistedJobState | undefined>;
  clearJobState(dosyaId: string): Promise<void>;
  saveManifest(manifest: DownloadManifest): Promise<void>;
  getManifest(dosyaId: string): Promise<DownloadManifest | undefined>;
  listManifests(): Promise<DownloadManifest[]>;
}

export function makeCacheKey(dosyaId: string, evrakId: string): string {
  return `${dosyaId}:${evrakId}`;
}

const DB_NAME = 'uyap_evrak_indirici_db';
const DB_VERSION = 1;
const STORE_DOCUMENTS = 'documents';
const STORE_JOBS = 'jobs';
const STORE_MANIFESTS = 'manifests';

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB hatası'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB işlem hatası'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB işlem iptal edildi'));
  });
}

export class IndexedDbCacheStore implements CacheStorage {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_DOCUMENTS)) {
          const docs = db.createObjectStore(STORE_DOCUMENTS, { keyPath: 'key' });
          docs.createIndex('by_dosyaId', 'dosyaId', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_JOBS)) {
          db.createObjectStore(STORE_JOBS, { keyPath: 'dosyaId' });
        }
        if (!db.objectStoreNames.contains(STORE_MANIFESTS)) {
          db.createObjectStore(STORE_MANIFESTS, { keyPath: 'dosyaId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB açılamadı'));
    });
    return this.dbPromise;
  }

  async putDocument(record: CachedDocumentRecord): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(STORE_DOCUMENTS, 'readwrite');
    tx.objectStore(STORE_DOCUMENTS).put({
      ...record,
      key: record.key || makeCacheKey(record.dosyaId, record.evrakId),
    });
    await transactionDone(tx);
  }

  async getDocument(
    dosyaId: string,
    evrakId: string
  ): Promise<CachedDocumentRecord | undefined> {
    const db = await this.open();
    const tx = db.transaction(STORE_DOCUMENTS, 'readonly');
    const result = await requestToPromise(
      tx.objectStore(STORE_DOCUMENTS).get(makeCacheKey(dosyaId, evrakId))
    );
    return result as CachedDocumentRecord | undefined;
  }

  async getCaseDocuments(dosyaId: string): Promise<CachedDocumentRecord[]> {
    const db = await this.open();
    const tx = db.transaction(STORE_DOCUMENTS, 'readonly');
    const index = tx.objectStore(STORE_DOCUMENTS).index('by_dosyaId');
    const result = await requestToPromise(index.getAll(dosyaId));
    return (result as CachedDocumentRecord[]) ?? [];
  }

  async hasDocument(dosyaId: string, evrakId: string): Promise<boolean> {
    const db = await this.open();
    const tx = db.transaction(STORE_DOCUMENTS, 'readonly');
    const key = await requestToPromise(
      tx.objectStore(STORE_DOCUMENTS).getKey(makeCacheKey(dosyaId, evrakId))
    );
    return key !== undefined;
  }

  async clearCaseDocuments(dosyaId: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(STORE_DOCUMENTS, 'readwrite');
    const index = tx.objectStore(STORE_DOCUMENTS).index('by_dosyaId');
    const keys = await requestToPromise(index.getAllKeys(dosyaId));
    const store = tx.objectStore(STORE_DOCUMENTS);
    for (const key of keys) {
      store.delete(key);
    }
    await transactionDone(tx);
  }

  async saveJobState(state: PersistedJobState): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(STORE_JOBS, 'readwrite');
    tx.objectStore(STORE_JOBS).put(state);
    await transactionDone(tx);
  }

  async getJobState(dosyaId: string): Promise<PersistedJobState | undefined> {
    const db = await this.open();
    const tx = db.transaction(STORE_JOBS, 'readonly');
    const result = await requestToPromise(tx.objectStore(STORE_JOBS).get(dosyaId));
    return result as PersistedJobState | undefined;
  }

  async clearJobState(dosyaId: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(STORE_JOBS, 'readwrite');
    tx.objectStore(STORE_JOBS).delete(dosyaId);
    await transactionDone(tx);
  }

  async saveManifest(manifest: DownloadManifest): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(STORE_MANIFESTS, 'readwrite');
    tx.objectStore(STORE_MANIFESTS).put(manifest);
    await transactionDone(tx);
  }

  async getManifest(dosyaId: string): Promise<DownloadManifest | undefined> {
    const db = await this.open();
    const tx = db.transaction(STORE_MANIFESTS, 'readonly');
    const result = await requestToPromise(tx.objectStore(STORE_MANIFESTS).get(dosyaId));
    return result as DownloadManifest | undefined;
  }

  async listManifests(): Promise<DownloadManifest[]> {
    const db = await this.open();
    const tx = db.transaction(STORE_MANIFESTS, 'readonly');
    const result = await requestToPromise(tx.objectStore(STORE_MANIFESTS).getAll());
    return (result as DownloadManifest[]) ?? [];
  }
}

export class MemoryCacheStore implements CacheStorage {
  private readonly documents = new Map<string, CachedDocumentRecord>();
  private readonly jobs = new Map<string, PersistedJobState>();
  private readonly manifests = new Map<string, DownloadManifest>();

  async putDocument(record: CachedDocumentRecord): Promise<void> {
    const key = record.key || makeCacheKey(record.dosyaId, record.evrakId);
    this.documents.set(key, {
      ...record,
      key,
      bytes: record.bytes.slice(0),
    });
  }

  async getDocument(
    dosyaId: string,
    evrakId: string
  ): Promise<CachedDocumentRecord | undefined> {
    const rec = this.documents.get(makeCacheKey(dosyaId, evrakId));
    return rec ? { ...rec, bytes: rec.bytes.slice(0) } : undefined;
  }

  async getCaseDocuments(dosyaId: string): Promise<CachedDocumentRecord[]> {
    const list: CachedDocumentRecord[] = [];
    for (const rec of this.documents.values()) {
      if (rec.dosyaId === dosyaId) {
        list.push({ ...rec, bytes: rec.bytes.slice(0) });
      }
    }
    return list;
  }

  async hasDocument(dosyaId: string, evrakId: string): Promise<boolean> {
    return this.documents.has(makeCacheKey(dosyaId, evrakId));
  }

  async clearCaseDocuments(dosyaId: string): Promise<void> {
    for (const [key, rec] of this.documents.entries()) {
      if (rec.dosyaId === dosyaId) {
        this.documents.delete(key);
      }
    }
  }

  async saveJobState(state: PersistedJobState): Promise<void> {
    this.jobs.set(state.dosyaId, {
      ...state,
      selectedEvrakIds: [...state.selectedEvrakIds],
      completedEvrakIds: [...state.completedEvrakIds],
      failedEntries: [...state.failedEntries],
      notUploadedEntries: [...state.notUploadedEntries],
      skippedEntries: [...state.skippedEntries],
    });
  }

  async getJobState(dosyaId: string): Promise<PersistedJobState | undefined> {
    const state = this.jobs.get(dosyaId);
    return state ? { ...state } : undefined;
  }

  async clearJobState(dosyaId: string): Promise<void> {
    this.jobs.delete(dosyaId);
  }

  async saveManifest(manifest: DownloadManifest): Promise<void> {
    this.manifests.set(manifest.dosyaId, {
      ...manifest,
      downloadedEvrakIds: [...manifest.downloadedEvrakIds],
      items: [...manifest.items],
    });
  }

  async getManifest(dosyaId: string): Promise<DownloadManifest | undefined> {
    return this.manifests.get(dosyaId);
  }

  async listManifests(): Promise<DownloadManifest[]> {
    return Array.from(this.manifests.values());
  }
}

export function createDefaultCacheStore(): CacheStorage {
  if (typeof indexedDB !== 'undefined') {
    return new IndexedDbCacheStore();
  }
  return new MemoryCacheStore();
}

/**
 * Önceki iskelet referansları için takma ad.
 */
export const CacheDb = IndexedDbCacheStore;
