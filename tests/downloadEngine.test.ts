import { describe, expect, it } from 'vitest';
import { DEFAULT_CONVERSION_OPTIONS } from '../src/types/download';
import type { CaseFile, DocumentNode } from '../src/types/uyap';
import { MemoryCacheStore } from '../src/services/cacheDb';
import { DownloadEngine } from '../src/services/downloadEngine';
import type { DownloadedDocumentPayload, UyapAdapter } from '../src/services/uyapAdapter';

const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
const HTML_LOGIN = new TextEncoder().encode(
  '<html><head><title>Giriş</title></head><body>nosession</body></html>'
);
const NOT_UPLOADED = new TextEncoder().encode('Evrak UYAP sistemine yüklenmemiş.');

const CASE_FILE: CaseFile = {
  dosyaId: 'D1',
  mahkemeAdi: 'Ankara 1. Asliye',
  esasNo: '2026/42',
  dosyaTuru: 'Hukuk',
  yargiTuru: '0',
};

function makeDoc(evrakId: string, name: string): DocumentNode {
  return {
    id: evrakId,
    evrakId,
    name,
    evrakTuru: 'Kararlar',
    isFolder: false,
    isAttachment: false,
    folderPath: ['Kararlar'],
    children: [],
  };
}

function makeMockAdapter(
  handler: (evrakId: string) => DownloadedDocumentPayload,
  isSessionActive: () => boolean
): UyapAdapter {
  return {
    setEndpointTemplate: () => {},
    getEndpointTemplates: () => [],
    getActiveCaseContext: async () => ({
      pageUrl: 'https://vatandas.uyap.gov.tr/',
      hasDocumentTree: true,
      cases: [],
    }),
    listCases: async () => [],
    listDocuments: async () => ({ caseName: '', pageTotal: 1, tree: [], documents: [] }),
    getDocumentMimeType: async () => 'Pdf',
    downloadDocument: async (_dosyaId, evrakId, yargiTuru) => {
      expect(yargiTuru).toBe('0');
      return handler(evrakId);
    },
    checkSessionActive: async () => isSessionActive(),
  };
}

describe('DownloadEngine', () => {
  it('pauses on session expiry without caching bad HTML, then resumes from cache', async () => {
    const cache = new MemoryCacheStore();
    let sessionAlive = true;
    const downloadedCalls: string[] = [];

    const adapter = makeMockAdapter(
      (evrakId) => {
        downloadedCalls.push(evrakId);
        if (evrakId === 'E2' && !sessionAlive) {
          return {
            bytes: HTML_LOGIN,
            status: 200,
            finalUrl: 'https://vatandas.uyap.gov.tr/',
            contentType: 'text/html',
          };
        }
        if (evrakId === 'E3') {
          return {
            bytes: NOT_UPLOADED,
            status: 200,
            finalUrl: 'https://vatandas.uyap.gov.tr/',
            contentType: 'text/plain',
          };
        }
        return {
          bytes: PDF_BYTES,
          status: 200,
          finalUrl: 'https://vatandas.uyap.gov.tr/',
          contentType: 'application/pdf',
        };
      },
      () => sessionAlive
    );

    const engine = new DownloadEngine({
      adapter,
      cache,
      sleepFn: async () => {},
      maxRetries: 2,
    });

    const job = {
      caseFile: CASE_FILE,
      selectedDocuments: [
        makeDoc('E1', 'Tensip'),
        makeDoc('E2', 'Ara Karar'),
        makeDoc('E3', 'Eksik Evrak'),
        makeDoc('E4', 'Manifestte Olan'),
      ],
      conversionOptions: DEFAULT_CONVERSION_OPTIONS,
      rateLimit: {
        minDelayMs: 0,
        maxDelayMs: 0,
        batchSize: 10,
        batchPauseMinMs: 0,
        batchPauseMaxMs: 0,
      },
      skipEvrakIds: new Set(['E4']),
    };

    // İlk denemede E1 iner, E2'de oturum düşer
    let callCount = 0;
    const originalDownload = adapter.downloadDocument.bind(adapter);
    adapter.downloadDocument = async (dId, eId, yt) => {
      callCount++;
      if (callCount === 2) {
        sessionAlive = false;
      }
      return originalDownload(dId, eId, yt);
    };

    await engine.start(job);
    expect(engine.getStatus()).toBe('paused_session');
    expect(await cache.hasDocument('D1', 'E1')).toBe(true);
    expect(await cache.hasDocument('D1', 'E2')).toBe(false);

    // Kullanıcı tekrar giriş yapar ve devam ettirir
    sessionAlive = true;
    await engine.resume();
    expect(engine.getStatus()).toBe('completed');

    const summary = engine.getSummary()!;
    expect(summary.total).toBe(4);
    expect(summary.downloaded).toBe(1); // E2
    expect(summary.cached).toBe(1); // E1
    expect(summary.notUploaded).toBe(1); // E3
    expect(summary.skipped).toBe(1); // E4
    expect(summary.failed).toBe(0);
    // E1 tekrar ağdan indirilmemiş olmalı
    expect(downloadedCalls.filter((id) => id === 'E1').length).toBe(1);
    expect(await cache.hasDocument('D1', 'E2')).toBe(true);
  });
});
