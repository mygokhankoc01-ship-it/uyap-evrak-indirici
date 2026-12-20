import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import type { CachedDocumentRecord } from '../src/services/cacheDb';
import {
  MANIFEST_FILE_NAME,
  REPORT_FILE_NAME,
  buildZipUint8Array,
  parseManifestJson,
  prepareCaseArchiveEntries,
} from '../src/services/zipPackager';
import type { DownloadSummary } from '../src/types/download';
import type { CaseFile, DocumentNode } from '../src/types/uyap';

const CASE_FILE: CaseFile = {
  dosyaId: 'D100',
  mahkemeAdi: 'İstanbul 1. Asliye',
  esasNo: '2026/12',
  dosyaTuru: 'Hukuk',
  yargiTuru: '1',
};

const DOCS: DocumentNode[] = [
  {
    id: 'E1',
    evrakId: 'E1',
    name: 'Dilekçe',
    evrakTuru: 'Dilekçeler',
    tarih: '2026-10-15',
    isFolder: false,
    isAttachment: false,
    folderPath: ['Dilekçeler'],
    children: [],
  },
  {
    id: 'E2',
    evrakId: 'E2',
    name: 'Bozuk Belge',
    evrakTuru: 'Kararlar',
    tarih: '2026-10-16',
    isFolder: false,
    isAttachment: false,
    folderPath: ['Kararlar'],
    children: [],
  },
  {
    id: 'E3',
    evrakId: 'E3',
    name: 'Tebligat',
    evrakTuru: 'Tebligat',
    tarih: '2026-10-17',
    isFolder: false,
    isAttachment: false,
    folderPath: ['Tebligat'],
    children: [],
  },
];

function makeCached(evrakId: string, ext: string, content: number[]): CachedDocumentRecord {
  const bytes = new Uint8Array(content);
  return {
    key: `D100:${evrakId}`,
    dosyaId: 'D100',
    evrakId,
    fileName: evrakId,
    extension: ext,
    sha256: `sha-${evrakId}`,
    bytes: bytes.buffer.slice(0),
    savedAt: '2026-10-17T10:00:00.000Z',
  };
}

const BASE_SUMMARY: DownloadSummary = {
  total: 3,
  downloaded: 3,
  converted: 0,
  skipped: 0,
  failed: 0,
  startedAt: '2026-10-17T10:00:00.000Z',
  finishedAt: '2026-10-17T10:00:10.000Z',
  entries: [],
};

const PDF_STUB = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);

describe('zipPackager', () => {
  it('supports original_only mode with manifest and report', async () => {
    const cached = [
      makeCached('E1', 'udf', [0x50, 0x4b, 0x03, 0x04]),
      makeCached('E3', 'pdf', Array.from(PDF_STUB)),
    ];

    const res = await prepareCaseArchiveEntries({
      caseFile: CASE_FILE,
      documents: DOCS,
      cachedRecords: cached,
      summary: BASE_SUMMARY,
      conversionOptions: {
        mode: 'original_only',
        addEsignNote: true,
        pdfSubfolder: true,
      },
    });

    const paths = res.entries.map((e) => e.relativePath);
    expect(paths.some((p) => p.endsWith('_E1.udf'))).toBe(true);
    expect(paths.some((p) => p.endsWith('_E3.pdf'))).toBe(true);
    expect(paths).toContain(MANIFEST_FILE_NAME);
    expect(paths).toContain(REPORT_FILE_NAME);

    const manifestText = new TextDecoder().decode(
      res.entries.find((e) => e.relativePath === MANIFEST_FILE_NAME)!.bytes
    );
    const parsed = parseManifestJson(manifestText);
    expect(parsed.dosyaId).toBe('D100');
    expect(parsed.downloadedEvrakIds).toEqual(['E1', 'E3']);
  });

  it('keeps originals and writes PDFs under PDF/ subfolder in original_and_pdf mode', async () => {
    const cached = [
      makeCached('E1', 'udf', [0x50, 0x4b, 0x03, 0x04]),
      makeCached('E2', 'udf', [0x01, 0x02, 0x03, 0x04]),
      makeCached('E3', 'pdf', Array.from(PDF_STUB)),
    ];

    const res = await prepareCaseArchiveEntries({
      caseFile: CASE_FILE,
      documents: DOCS,
      cachedRecords: cached,
      summary: BASE_SUMMARY,
      conversionOptions: {
        mode: 'original_and_pdf',
        addEsignNote: true,
        pdfSubfolder: true,
      },
      convertFn: async (req) => {
        if (req.fileName.includes('Bozuk')) {
          return { ok: false, error: 'content.xml bulunamadı' };
        }
        return { ok: true, pdfBytes: PDF_STUB, hasEsign: true, pageCount: 1 };
      },
    });

    const paths = res.entries.map((e) => e.relativePath);
    expect(paths.some((p) => p.includes('/Dilekçeler/') && p.endsWith('_E1.udf'))).toBe(true);
    expect(paths.some((p) => p.includes('/PDF/Dilekçeler/') && p.endsWith('_E1.pdf'))).toBe(true);
    // Zaten PDF olan E3 de PDF/ alt klasöründe aynalanmalı ve PDF/ kök klasörün içinde olmalı
    expect(paths.some((p) => p.startsWith('İstanbul 1. Asliye_2026_12/Tebligat/') && p.endsWith('_E3.pdf'))).toBe(true);
    expect(paths.some((p) => p.startsWith('İstanbul 1. Asliye_2026_12/PDF/Tebligat/') && p.endsWith('_E3.pdf'))).toBe(true);
    expect(paths.some((p) => p.startsWith('PDF/'))).toBe(false);
    // Hata toleransı: E2 orijinali korundu, PDF oluşturulmadı
    expect(paths.some((p) => p.endsWith('_E2.udf'))).toBe(true);
    expect(paths.some((p) => p.endsWith('_E2.pdf'))).toBe(false);
    expect(res.summary.converted).toBe(1);
    expect(res.summary.failed).toBe(1);

    const reportText = new TextDecoder().decode(
      res.entries.find((e) => e.relativePath === REPORT_FILE_NAME)!.bytes
    );
    expect(reportText).toContain('content.xml bulunamadı');
  });

  it('builds a valid readable ZIP in pdf_only mode preserving original on conversion error', async () => {
    const cached = [
      makeCached('E1', 'udf', [0x50, 0x4b, 0x03, 0x04]),
      makeCached('E2', 'udf', [0x01, 0x02, 0x03, 0x04]),
    ];

    const res = await prepareCaseArchiveEntries({
      caseFile: CASE_FILE,
      documents: DOCS,
      cachedRecords: cached,
      summary: BASE_SUMMARY,
      conversionOptions: {
        mode: 'pdf_only',
        addEsignNote: false,
        pdfSubfolder: false,
      },
      convertFn: async (req) => {
        if (req.fileName.includes('Bozuk')) {
          return { ok: false, error: 'Bozuk ZIP' };
        }
        return { ok: true, pdfBytes: PDF_STUB, pageCount: 1 };
      },
    });

    const zipBytes = await buildZipUint8Array(res.entries);
    const loaded = await JSZip.loadAsync(zipBytes);
    const names = Object.keys(loaded.files);

    expect(names.some((n) => n.endsWith('_E1.pdf'))).toBe(true);
    expect(names.some((n) => n.endsWith('_E1.udf'))).toBe(false);
    expect(names.some((n) => n.endsWith('_E2.udf'))).toBe(true);
    expect(names).toContain(MANIFEST_FILE_NAME);
    expect(names).toContain(REPORT_FILE_NAME);
  });
});
