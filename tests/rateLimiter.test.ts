import { describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/utils/rateLimiter';

describe('RateLimiter', () => {
  it('applies jittered delay and periodic batch pause', async () => {
    const sleeps: number[] = [];
    const limiter = new RateLimiter(
      {
        minDelayMs: 1500,
        maxDelayMs: 2500,
        batchSize: 3,
        batchPauseMinMs: 5000,
        batchPauseMaxMs: 8000,
      },
      {
        randomFn: () => 0.5,
        sleepFn: async (ms) => {
          sleeps.push(ms);
        },
      }
    );

    expect(await limiter.waitBeforeNext(0)).toBe(0);
    expect(await limiter.waitBeforeNext(1)).toBe(2000);
    expect(await limiter.waitBeforeNext(2)).toBe(2000);
    // 3. evraktan sonra batch molası eklenir: 2000 + 6500 = 8500
    expect(await limiter.waitBeforeNext(3)).toBe(8500);
    expect(sleeps).toEqual([2000, 2000, 8500]);
  });

  it('increases backoff on transient errors and relaxes on success', () => {
    const limiter = new RateLimiter(
      {
        minDelayMs: 1000,
        maxDelayMs: 1000,
        batchSize: 10,
        batchPauseMinMs: 0,
        batchPauseMaxMs: 0,
      },
      { randomFn: () => 0 }
    );

    limiter.recordTransientError();
    expect(limiter.getBackoffMultiplier()).toBeGreaterThan(1);
    limiter.recordTransientError();
    expect(limiter.getBackoffMultiplier()).toBe(2);
    limiter.recordSuccess();
    expect(limiter.getBackoffMultiplier()).toBeLessThan(2);
  });

  it('aborts immediately when signal is aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const limiter = new RateLimiter({
      minDelayMs: 2000,
      maxDelayMs: 2000,
      batchSize: 10,
      batchPauseMinMs: 0,
      batchPauseMaxMs: 0,
    });
    await expect(limiter.waitBeforeNext(1, controller.signal)).rejects.toThrow();
  });
});
