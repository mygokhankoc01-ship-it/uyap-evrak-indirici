import type {
  ConversionOptions,
  DownloadJobStatus,
  DownloadProgressSnapshot,
  DownloadReportEntry,
  DownloadSummary,
  PersistedJobState,
  RateLimitConfig,
} from '../types/download';
import { DEFAULT_RATE_LIMIT_CONFIG } from '../types/download';
import type { CaseFile, DocumentNode } from '../types/uyap';
import { validateDocumentBytes } from '../utils/magicBytes';
import { Logger } from '../utils/logger';
import {
  RateLimiter,
  abortableSleep,
  type SleepFn,
} from '../utils/rateLimiter';
import {
  createDefaultCacheStore,
  makeCacheKey,
  type CachedDocumentRecord,
  type CacheStorage,
} from './cacheDb';
import {
  UyapSessionExpiredError,
  UyapVatandasAdapter,
  type UyapAdapter,
} from './uyapAdapter';

export interface DownloadJobInput {
  caseFile: CaseFile;
  selectedDocuments: DocumentNode[];
  conversionOptions: ConversionOptions;
  rateLimit: RateLimitConfig;
  skipEvrakIds?: Set<string>;
}

export interface DownloadEngineDeps {
  adapter?: UyapAdapter;
  cache?: CacheStorage;
  logger?: Logger;
  sleepFn?: SleepFn;
  randomFn?: () => number;
  maxRetries?: number;
}

export type ProgressListener = (snapshot: DownloadProgressSnapshot) => void;

const DEFAULT_MAX_RETRIES = 3;

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function isTransientHttpError(message: string): boolean {
  return /HTTP\s+(429|5\d\d)/i.test(message);
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return '';
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function flattenLeafDocuments(nodes: DocumentNode[]): DocumentNode[] {
  const seen = new Set<string>();
  const out: DocumentNode[] = [];
  for (const node of nodes) {
    if (node.isFolder || !node.evrakId) continue;
    if (seen.has(node.evrakId)) continue;
    seen.add(node.evrakId);
    out.push(node);
  }
  return out;
}

export class DownloadEngine {
  private readonly adapter: UyapAdapter;
  private readonly cache: CacheStorage;
  private readonly logger: Logger;
  private readonly sleepFn: SleepFn;
  private readonly randomFn?: () => number;
  private readonly maxRetries: number;

  private status: DownloadJobStatus = 'idle';
  private queue: DownloadJobInput[] = [];
  private activeJob: DownloadJobInput | null = null;
  private activeAbortController: AbortController | null = null;
  private pauseRequested = false;
  private cancelRequested = false;
  private progressListeners = new Set<ProgressListener>();
  private lastSummary: DownloadSummary | null = null;
  private rateLimiter = new RateLimiter(DEFAULT_RATE_LIMIT_CONFIG);

  constructor(deps?: DownloadEngineDeps) {
    this.adapter = deps?.adapter ?? new UyapVatandasAdapter();
    this.cache = deps?.cache ?? createDefaultCacheStore();
    this.logger = deps?.logger ?? new Logger();
    this.sleepFn = deps?.sleepFn ?? abortableSleep;
    this.randomFn = deps?.randomFn;
    this.maxRetries = deps?.maxRetries ?? DEFAULT_MAX_RETRIES;
  }

  getStatus(): DownloadJobStatus {
    return this.status;
  }

  getLogger(): Logger {
    return this.logger;
  }

  getSummary(): DownloadSummary | null {
    return this.lastSummary;
  }

  getQueue(): readonly DownloadJobInput[] {
    return [...this.queue];
  }

  onProgress(listener: ProgressListener): () => void {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  }

  enqueue(job: DownloadJobInput): void {
    this.queue.push(job);
    this.logger.log(
      'info',
      `Kuyruğa eklendi: ${job.caseFile.mahkemeAdi} ${job.caseFile.esasNo} (${flattenLeafDocuments(job.selectedDocuments).length} evrak)`
    );
    if (this.status === 'idle') {
      this.status = 'queued';
    }
  }

  removeFromQueue(dosyaId: string): void {
    this.queue = this.queue.filter((j) => j.caseFile.dosyaId !== dosyaId);
  }

  clearQueue(): void {
    this.queue = [];
    if (this.status === 'queued') {
      this.status = 'idle';
    }
  }

  async getCaseCachedRecords(dosyaId: string): Promise<CachedDocumentRecord[]> {
    return this.cache.getCaseDocuments(dosyaId);
  }

  async clearCaseCache(dosyaId: string): Promise<void> {
    await this.cache.clearCaseDocuments(dosyaId);
    await this.cache.clearJobState(dosyaId);
    this.logger.log('info', `Önbellek temizlendi (dosyaId: ${dosyaId}).`);
  }

  async start(job?: DownloadJobInput): Promise<void> {
    if (
      this.status === 'running' ||
      this.status === 'converting' ||
      this.status === 'packaging'
    ) {
      if (job) {
        this.enqueue(job);
      }
      return;
    }

    if (job) {
      this.queue.unshift(job);
    }

    this.pauseRequested = false;
    this.cancelRequested = false;

    while (this.queue.length > 0 && !this.pauseRequested && !this.cancelRequested) {
      const next = this.queue.shift()!;
      this.activeJob = next;
      await this.runSingleJob(next);
      if (
        this.status === 'paused_session' ||
        this.status === 'paused_user' ||
        this.status === 'cancelled'
      ) {
        break;
      }
    }
  }

  pause(): void {
    if (this.status !== 'running' && this.status !== 'queued') {
      return;
    }
    this.pauseRequested = true;
    this.status = 'paused_user';
    this.activeAbortController?.abort();
    this.logger.log('warn', 'İndirme kullanıcı tarafından duraklatıldı.');
  }

  async resume(): Promise<void> {
    if (this.status !== 'paused_user' && this.status !== 'paused_session') {
      return;
    }

    if (this.status === 'paused_session') {
      const isOpen = await this.adapter.checkSessionActive();
      if (!isOpen) {
        this.logger.log(
          'error',
          'UYAP oturumu hâlâ kapalı görünüyor. Lütfen portala yeniden giriş yaptıktan sonra Devam Et butonuna basın.'
        );
        return;
      }
      this.logger.log('success', 'UYAP oturumu doğrulandı. İndirme kaldığı yerden sürdürülüyor.');
    }

    if (!this.activeJob && this.queue.length === 0) {
      this.status = 'idle';
      return;
    }

    this.pauseRequested = false;
    this.cancelRequested = false;

    if (this.activeJob) {
      this.queue.unshift(this.activeJob);
    }
    await this.start();
  }

  cancel(): void {
    this.cancelRequested = true;
    this.pauseRequested = false;
    this.status = 'cancelled';
    this.activeAbortController?.abort();
    this.activeJob = null;
    this.queue = [];
    this.logger.log('warn', 'İndirme işlemi iptal edildi.');
  }

  private emitProgress(snapshot: DownloadProgressSnapshot): void {
    for (const listener of this.progressListeners) {
      listener(snapshot);
    }
  }

  private async runSingleJob(job: DownloadJobInput): Promise<void> {
    const docs = flattenLeafDocuments(job.selectedDocuments);
    const total = docs.length;
    const startedAtMs = Date.now();
    const startedAt = new Date(startedAtMs).toISOString();

    this.status = 'running';
    this.activeAbortController = new AbortController();
    const signal = this.activeAbortController.signal;

    this.rateLimiter = new RateLimiter(job.rateLimit, {
      sleepFn: this.sleepFn,
      randomFn: this.randomFn,
    });

    const entries: DownloadReportEntry[] = [];
    const completedIds = new Set<string>();
    const failedEntries: DownloadReportEntry[] = [];
    const notUploadedEntries: DownloadReportEntry[] = [];
    const skippedEntries: DownloadReportEntry[] = [];

    let downloaded = 0;
    let fromCache = 0;
    let skipped = 0;
    let failed = 0;
    let notUploaded = 0;
    let processed = 0;
    let networkCompletedCount = 0;

    const persistState = async (status: DownloadJobStatus) => {
      const persisted: PersistedJobState = {
        dosyaId: job.caseFile.dosyaId,
        caseFile: job.caseFile,
        status,
        selectedEvrakIds: docs.map((d) => d.evrakId),
        completedEvrakIds: Array.from(completedIds),
        failedEntries,
        notUploadedEntries,
        skippedEntries,
        updatedAt: new Date().toISOString(),
      };
      await this.cache.saveJobState(persisted);
    };

    const report = (currentDocumentName?: string) => {
      const elapsedMs = Date.now() - startedAtMs;
      const avgPerItem = processed > 0 ? elapsedMs / processed : 0;
      const remainingItems = Math.max(0, total - processed);
      const estimatedRemainingMs = processed > 0 ? Math.round(avgPerItem * remainingItems) : undefined;
      const percent = total > 0 ? Math.round((processed / total) * 100) : 100;

      this.emitProgress({
        status: this.status,
        activeCase: job.caseFile,
        total,
        processed,
        downloaded,
        fromCache,
        skipped,
        failed,
        notUploaded,
        currentDocumentName,
        elapsedMs,
        estimatedRemainingMs,
        percent,
        queueLength: this.queue.length,
      });
    };

    this.logger.log(
      'info',
      `Başlatıldı: ${job.caseFile.mahkemeAdi} ${job.caseFile.esasNo} (${total} evrak)`
    );
    report();

    for (const doc of docs) {
      if (this.cancelRequested || signal.aborted) {
        if (this.pauseRequested) {
          this.status = 'paused_user';
          await persistState('paused_user');
          report(doc.name);
          return;
        }
        this.status = 'cancelled';
        await persistState('cancelled');
        report(doc.name);
        return;
      }

      // 1) Artımlı güncelleme: önceki manifestten gelen evrakları atla
      if (job.skipEvrakIds?.has(doc.evrakId)) {
        const entry: DownloadReportEntry = {
          evrakId: doc.evrakId,
          name: doc.name,
          status: 'skipped',
          reason: 'Önceki indirmede (manifest) mevcut.',
        };
        entries.push(entry);
        skippedEntries.push(entry);
        skipped++;
        processed++;
        report(doc.name);
        continue;
      }

      // 2) IndexedDB önbellek kontrolü (Duraklat / Devam Et için)
      if (await this.cache.hasDocument(job.caseFile.dosyaId, doc.evrakId)) {
        const entry: DownloadReportEntry = {
          evrakId: doc.evrakId,
          name: doc.name,
          status: 'cached',
          reason: 'Önbellekten kullanıldı (daha önce indirildi).',
        };
        entries.push(entry);
        completedIds.add(doc.evrakId);
        fromCache++;
        processed++;
        report(doc.name);
        continue;
      }

      // 3) Hız sınırı (sadece gerçek ağ isteklerinden önce)
      try {
        await this.rateLimiter.waitBeforeNext(networkCompletedCount, signal);
      } catch (err) {
        if (isAbortError(err)) {
          const nextStatus: DownloadJobStatus = this.pauseRequested
            ? 'paused_user'
            : 'cancelled';
          this.status = nextStatus;
          await persistState(nextStatus);
          report(doc.name);
          return;
        }
        throw err;
      }

      // 4) İndirme + Magic-Byte doğrulama + yeniden deneme
      report(doc.name);
      let attemptError = '';
      let handled = false;

      for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
        if (this.cancelRequested || signal.aborted) {
          const nextStatus: DownloadJobStatus = this.pauseRequested
            ? 'paused_user'
            : 'cancelled';
          this.status = nextStatus;
          await persistState(nextStatus);
          report(doc.name);
          return;
        }

        try {
          const payload = await this.adapter.downloadDocument(
            job.caseFile.dosyaId,
            doc.evrakId,
            job.caseFile.yargiTuru
          );

          const validation = validateDocumentBytes(payload.bytes, {
            contentType: payload.contentType,
            contentDisposition: payload.contentDisposition,
            mimeHint: payload.mimeHint,
          });

          // Oturum düştü tespiti
          if (validation.isSessionExpiredHtml) {
            this.status = 'paused_session';
            await persistState('paused_session');
            this.logger.log(
              'error',
              `Oturum düştü (${doc.name}). Bozuk sayfa kaydedilmedi. Yeniden giriş yapıp "Devam Et" butonuna basın.`
            );
            report(doc.name);
            return;
          }

          // HTML görünümlü yanıtlar gerçek belge olabilir (örn. Vekalet Pulu Makbuzu).
          // Kaydetmeden önce oturumun gerçekten açık olduğunu doğrula.
          if (validation.needsSessionVerification) {
            const sessionOk = await this.adapter.checkSessionActive();
            if (!sessionOk) {
              this.status = 'paused_session';
              await persistState('paused_session');
              this.logger.log(
                'error',
                `Oturum kapandı (${doc.name}). HTML yanıtı güvenlik nedeniyle kaydedilmedi. Yeniden giriş yapıp "Devam Et" butonuna basın.`
              );
              report(doc.name);
              return;
            }
          }

          // "Evrak UYAP sistemine yüklenmemiş" — hata değil, tekrar deneme yok
          if (validation.isNotUploaded) {
            const entry: DownloadReportEntry = {
              evrakId: doc.evrakId,
              name: doc.name,
              status: 'not_uploaded',
              reason: validation.reason || 'Evrak UYAP sistemine yüklenmemiş.',
            };
            entries.push(entry);
            notUploadedEntries.push(entry);
            notUploaded++;
            processed++;
            networkCompletedCount++;
            this.logger.log('warn', `UYAP'ta yüklenmemiş: ${doc.name}`);
            handled = true;
            break;
          }

          if (!validation.isValidDocument) {
            throw new Error(validation.reason || 'Geçersiz belge yanıtı.');
          }

          const sha256 = await computeSha256Hex(payload.bytes);
          await this.cache.putDocument({
            key: makeCacheKey(job.caseFile.dosyaId, doc.evrakId),
            dosyaId: job.caseFile.dosyaId,
            evrakId: doc.evrakId,
            fileName: payload.suggestedFileName || doc.name,
            extension: validation.extension,
            contentType: payload.contentType,
            sha256: sha256 || undefined,
            bytes: toArrayBuffer(payload.bytes),
            savedAt: new Date().toISOString(),
          });

          const entry: DownloadReportEntry = {
            evrakId: doc.evrakId,
            name: doc.name,
            status: 'downloaded',
          };
          entries.push(entry);
          completedIds.add(doc.evrakId);
          downloaded++;
          processed++;
          networkCompletedCount++;
          this.rateLimiter.recordSuccess();
          await persistState('running');
          this.logger.log('success', `İndirildi (${validation.extension.toUpperCase()}): ${doc.name}`);
          handled = true;
          break;
        } catch (err) {
          if (err instanceof UyapSessionExpiredError) {
            this.status = 'paused_session';
            await persistState('paused_session');
            this.logger.log('error', err.message);
            report(doc.name);
            return;
          }
          if (isAbortError(err)) {
            const nextStatus: DownloadJobStatus = this.pauseRequested
              ? 'paused_user'
              : 'cancelled';
            this.status = nextStatus;
            await persistState(nextStatus);
            report(doc.name);
            return;
          }

          attemptError = err instanceof Error ? err.message : String(err);
          this.rateLimiter.recordTransientError();

          if (attempt < this.maxRetries) {
            const retryWaitMs = isTransientHttpError(attemptError)
              ? 1500 * attempt
              : 1000 * attempt;
            this.logger.log(
              'warn',
              `Yeniden deneme ${attempt}/${this.maxRetries}: ${doc.name} (${attemptError})`
            );
            try {
              await this.sleepFn(retryWaitMs, signal);
            } catch (sleepErr) {
              if (isAbortError(sleepErr)) {
                const nextStatus: DownloadJobStatus = this.pauseRequested
                  ? 'paused_user'
                  : 'cancelled';
                this.status = nextStatus;
                await persistState(nextStatus);
                report(doc.name);
                return;
              }
            }
          }
        }
      }

      if (!handled) {
        const entry: DownloadReportEntry = {
          evrakId: doc.evrakId,
          name: doc.name,
          status: 'failed',
          reason: attemptError || 'Bilinmeyen hata.',
        };
        entries.push(entry);
        failedEntries.push(entry);
        failed++;
        processed++;
        networkCompletedCount++;
        await persistState('running');
        this.logger.log('error', `İndirilemedi: ${doc.name} (${entry.reason})`);
      }

      report(doc.name);
    }

    this.status = 'completed';
    await persistState('completed');
    this.activeJob = null;

    this.lastSummary = {
      total,
      downloaded,
      converted: 0,
      skipped,
      failed,
      cached: fromCache,
      notUploaded,
      startedAt,
      finishedAt: new Date().toISOString(),
      entries,
    };

    this.logger.log(
      'success',
      `Tamamlandı: ${downloaded} indirildi, ${fromCache} önbellek, ${skipped} atlandı, ${notUploaded} UYAP'ta yok, ${failed} hata.`
    );
    report();
  }
}
