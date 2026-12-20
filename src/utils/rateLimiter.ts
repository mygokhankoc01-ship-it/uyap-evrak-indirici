import type { RateLimitConfig } from '../types/download';

export type SleepFn = (ms: number, signal?: AbortSignal) => Promise<void>;

let workerSleepSingleton: ((ms: number) => Promise<void>) | null | undefined;

function getWorkerSleep(): ((ms: number) => Promise<void>) | null {
  if (workerSleepSingleton !== undefined) {
    return workerSleepSingleton;
  }
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    workerSleepSingleton = null;
    return null;
  }
  try {
    const code = 'onmessage=e=>setTimeout(()=>postMessage(e.data.id),e.data.ms)';
    const blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const worker = new Worker(blobUrl);
    const pending = new Map<number, () => void>();
    let seq = 0;
    worker.onmessage = (event: MessageEvent<{ id?: number } | number>) => {
      const id = typeof event.data === 'number' ? event.data : event.data?.id;
      if (id === undefined) return;
      const resolve = pending.get(id);
      if (resolve) {
        pending.delete(id);
        resolve();
      }
    };
    workerSleepSingleton = (ms: number) =>
      new Promise<void>((resolve) => {
        const id = ++seq;
        pending.set(id, resolve);
        worker.postMessage({ id, ms });
      });
    return workerSleepSingleton;
  } catch {
    // MV3 CSP blob worker'ı engelleyebilir; setTimeout fallback'e düş.
    workerSleepSingleton = null;
    return null;
  }
}

export function createAbortError(): Error {
  const err = new Error('İşlem iptal edildi.');
  err.name = 'AbortError';
  return err;
}

/**
 * Arka plan sekme yavaşlamasına karşı mümkünse Web Worker zamanlayıcısı kullanır,
 * AbortSignal tetiklendiğinde beklemeden AbortError fırlatır.
 */
export async function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw createAbortError();
  }
  if (ms <= 0) {
    return;
  }

  const workerSleep = getWorkerSleep();

  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (timerId !== undefined) {
        clearTimeout(timerId);
        timerId = undefined;
      }
      signal?.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(createAbortError());
    };

    const onDone = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    signal?.addEventListener('abort', onAbort, { once: true });

    if (workerSleep) {
      void workerSleep(ms).then(onDone);
    } else {
      timerId = setTimeout(onDone, ms);
    }
  });
}

function randomBetween(min: number, max: number, randomFn: () => number): number {
  const low = Math.max(0, Math.min(min, max));
  const high = Math.max(low, max);
  return Math.round(low + (high - low) * randomFn());
}

export interface RateLimiterOptions {
  sleepFn?: SleepFn;
  randomFn?: () => number;
}

export class RateLimiter {
  private readonly sleepFn: SleepFn;
  private readonly randomFn: () => number;
  private backoffMultiplier = 1;

  constructor(
    private config: RateLimitConfig,
    options?: RateLimiterOptions
  ) {
    this.sleepFn = options?.sleepFn ?? abortableSleep;
    this.randomFn = options?.randomFn ?? Math.random;
  }

  getConfig(): RateLimitConfig {
    return { ...this.config };
  }

  updateConfig(config: RateLimitConfig): void {
    this.config = { ...config };
  }

  getBackoffMultiplier(): number {
    return this.backoffMultiplier;
  }

  recordTransientError(): void {
    this.backoffMultiplier = Math.min(2, Number((this.backoffMultiplier * 1.5).toFixed(2)));
  }

  recordSuccess(): void {
    if (this.backoffMultiplier > 1) {
      this.backoffMultiplier = Math.max(1, Number((this.backoffMultiplier * 0.85).toFixed(2)));
    }
  }

  computeDelayMs(completedNetworkCount: number): number {
    const baseDelay = randomBetween(
      this.config.minDelayMs,
      this.config.maxDelayMs,
      this.randomFn
    );
    let total = Math.round(baseDelay * this.backoffMultiplier);

    if (
      this.config.batchSize > 0 &&
      completedNetworkCount > 0 &&
      completedNetworkCount % this.config.batchSize === 0
    ) {
      const batchPause = randomBetween(
        this.config.batchPauseMinMs,
        this.config.batchPauseMaxMs,
        this.randomFn
      );
      total += batchPause;
    }

    return total;
  }

  async waitBeforeNext(
    completedNetworkCount: number,
    signal?: AbortSignal
  ): Promise<number> {
    if (completedNetworkCount <= 0) {
      if (signal?.aborted) {
        throw createAbortError();
      }
      return 0;
    }

    const delayMs = this.computeDelayMs(completedNetworkCount);
    await this.sleepFn(delayMs, signal);
    return delayMs;
  }
}
