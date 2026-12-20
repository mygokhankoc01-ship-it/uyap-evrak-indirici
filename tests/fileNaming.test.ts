import { describe, expect, it } from 'vitest';
import {
  PathDeduplicator,
  buildDocumentRelativePath,
  formatIsoDate,
  sanitizeSegment,
} from '../src/utils/fileNaming';

describe('fileNaming', () => {
  it('cleans invalid Windows characters while preserving Turkish characters', () => {
    expect(sanitizeSegment('İstinaf/Dilekçesi: ğüşiöç *?"<>|')).toBe(
      'İstinaf_Dilekçesi_ ğüşiöç ______'
    );
  });

  it('prefixes Windows reserved device names', () => {
    expect(sanitizeSegment('CON')).toBe('_CON');
    expect(sanitizeSegment('nul.pdf')).toBe('_nul.pdf');
    expect(sanitizeSegment('LPT1')).toBe('_LPT1');
  });

  it('formats Turkish dates to ISO YYYY-MM-DD', () => {
    expect(formatIsoDate('15/10/2026')).toBe('2026-10-15');
    expect(formatIsoDate('03.02.2025')).toBe('2025-02-03');
    expect(formatIsoDate('2026-11-07')).toBe('2026-11-07');
  });

  it('truncates long paths safely while keeping evrakId and extension', () => {
    const path = buildDocumentRelativePath(
      {
        mahkemeAdi: 'İstanbul Anadolu 12. Asliye Hukuk Mahkemesi',
        esasNo: '2026/1234',
        folderPath: [
          'Çok Uzun Bir Klasör Adı Birinci Seviye Örnek',
          'Çok Uzun Bir Alt Klasör Adı İkinci Seviye Talimat Dosyası',
          'Üçüncü Seviye Çok Uzun Bir Dizin Adı Deneme',
        ],
        tarih: '15/10/2026',
        evrakAdi:
          'Bilirkişi Ek Raporuna İtiraz Dilekçesi ve Çok Uzun Açıklamalı Ek Evrak İsmi Deneme',
        evrakId: '987654321',
        extension: 'udf',
      },
      180
    );

    expect(path.length).toBeLessThanOrEqual(180);
    expect(path.endsWith('_987654321.udf')).toBe(true);
  });

  it('cleans duplicate root, Tüm Evraklar, count suffixes, repeated dates, and long encrypted evrakId', () => {
    const path = buildDocumentRelativePath({
      mahkemeAdi: 'Bursa 5. Asliye Hukuk Mahkemesi',
      esasNo: '2026/464',
      folderPath: [
        'Bursa 5. Asliye Hukuk Mahkemesi 2026/464',
        'Tüm Evraklar',
        '2026/464 (Hukuk Dava Dosyası)',
        'Reddiyat Fişi (Posta Reddiyat) (4)',
      ],
      tarih: '2026-10-28',
      evrakAdi: 'Reddiyat Fişi (Posta Reddiyat) 28/10/2026',
      evrakId: 'HKFH26FtGOTKSMSD@SFEzNVyqXcgxco2N47iC9b2Yxz9iKsC0hAyUMYWGTjz8Jig',
      extension: 'udf',
    });

    expect(path.startsWith('Bursa 5. Asliye Hukuk Mahkemesi_2026_464/')).toBe(true);
    expect(path).not.toContain('Tüm Evraklar');
    expect(path).not.toContain('(4)');
    expect(path).toContain('Reddiyat Fişi (Posta Reddiyat)/');
    expect(path).not.toContain('28_10_2026');
    expect(path).toMatch(/_[0-9a-f]{8}\.udf$/);
  });

  it('prefers evrakNo over evrakId hash when available', () => {
    const path = buildDocumentRelativePath({
      mahkemeAdi: 'Ankara 1. Asliye Hukuk Mahkemesi',
      esasNo: '2026/10',
      folderPath: ['Ara Karar Evrakı (2)'],
      tarih: '08/12/2026',
      evrakAdi: 'Ara Karar Evrakı 08/12/2026',
      evrakId: 'VERY_LONG_ENCRYPTED_ID_1234567890_ABCDEFGH',
      evrakNo: '17647',
      extension: 'udf',
    });

    expect(path).toBe(
      'Ankara 1. Asliye Hukuk Mahkemesi_2026_10/Ara Karar Evrakı/2026-12-08_Ara Karar Evrakı_17647.udf'
    );
  });

  it('deduplicates colliding paths case-insensitively', () => {
    const dedup = new PathDeduplicator(210);
    const p1 = dedup.reserve('Mahkeme_2026_1/Karar/2026-10-15_Karar_123.pdf');
    const p2 = dedup.reserve('Mahkeme_2026_1/Karar/2026-10-15_karar_123.pdf');
    const p3 = dedup.reserve('Mahkeme_2026_1/Karar/2026-10-15_Karar_123.pdf');

    expect(p1).toBe('Mahkeme_2026_1/Karar/2026-10-15_Karar_123.pdf');
    expect(p2).toBe('Mahkeme_2026_1/Karar/2026-10-15_karar_123 (2).pdf');
    expect(p3).toBe('Mahkeme_2026_1/Karar/2026-10-15_Karar_123 (3).pdf');
  });
});
