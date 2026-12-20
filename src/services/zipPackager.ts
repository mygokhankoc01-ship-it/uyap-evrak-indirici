import JSZip from 'jszip';
import type {
  ConversionOptions,
  DownloadManifest,
  DownloadReportEntry,
  DownloadSummary,
  ManifestItem,
  OutputMode,
} from '../types/download';
import type { ConvertTargetFormat } from '../types/messages';
import type { CaseFile, DocumentNode } from '../types/uyap';
import {
  PathDeduplicator,
  buildCaseRootFolder,
  buildDocumentRelativePath,
  sanitizeSegment,
} from '../utils/fileNaming';
import type { CachedDocumentRecord } from './cacheDb';
import {
  requestPdfConversion,
  type ConversionClientRequest,
  type ConversionClientResponse,
} from './conversionClient';

export const MANIFEST_FILE_NAME = '_manifest.json';
export const REPORT_FILE_NAME = '_indirme_raporu.txt';

export interface PackageEntry {
  relativePath: string;
  bytes: Uint8Array;
}

export interface PackageRequest {
  outputMode: OutputMode;
  archiveFileName: string;
  entries: PackageEntry[];
  manifest: DownloadManifest;
  summary: DownloadSummary;
  directoryHandle?: FileSystemDirectoryHandle;
}

export type PdfConvertFn = (
  request: ConversionClientRequest
) => Promise<ConversionClientResponse>;

export interface PrepareArchiveParams {
  caseFile: CaseFile;
  documents: DocumentNode[];
  cachedRecords: CachedDocumentRecord[];
  summary: DownloadSummary;
  conversionOptions: ConversionOptions;
  convertFn?: PdfConvertFn;
  onConvertProgress?: (current: number, total: number, fileName: string) => void;
}

export interface PreparedArchiveResult {
  entries: PackageEntry[];
  manifest: DownloadManifest;
  summary: DownloadSummary;
  archiveFileName: string;
}

const ALREADY_COMPRESSED_EXT = new Set([
  'pdf',
  'jpg',
  'jpeg',
  'png',
  'gif',
  'zip',
  'udf',
  'docx',
  'xlsx',
]);

function getConvertibleFormat(extension: string): ConvertTargetFormat | null {
  const lower = extension.replace(/^\./, '').toLowerCase();
  if (lower === 'udf') return 'udf';
  if (lower === 'tif' || lower === 'tiff') return 'tiff';
  return null;
}

function replaceExtension(relativePath: string, newExt: string): string {
  const dot = relativePath.lastIndexOf('.');
  const slash = relativePath.lastIndexOf('/');
  const cleanExt = newExt.replace(/^\./, '');
  if (dot > slash) {
    return `${relativePath.slice(0, dot)}.${cleanExt}`;
  }
  return `${relativePath}.${cleanExt}`;
}

function makePdfSubfolderPath(originalPath: string): string {
  const pdfBase = replaceExtension(originalPath, 'pdf');
  const slashIdx = pdfBase.indexOf('/');
  if (slashIdx > 0) {
    const actualRoot = pdfBase.slice(0, slashIdx);
    const rest = pdfBase.slice(slashIdx + 1);
    return `${actualRoot}/PDF/${rest}`;
  }
  return `PDF/${pdfBase}`;
}

function modeLabel(mode: ConversionOptions['mode']): string {
  if (mode === 'original_only') return 'Sadece Orijinal';
  if (mode === 'pdf_only') return 'Sadece PDF (UDF/TIFF yerel dönüştürülür)';
  return 'Orijinal + PDF (Önerilen)';
}

function statusLabel(status: DownloadReportEntry['status']): string {
  switch (status) {
    case 'downloaded':
      return 'İNDİRİLDİ';
    case 'cached':
      return 'ÖNBELLEK';
    case 'converted':
      return 'PDF ÇEVRİLDİ';
    case 'skipped':
      return 'ATLANDI';
    case 'not_uploaded':
      return 'UYAPTA YOK';
    case 'failed':
      return 'HATA';
  }
}

export function buildDownloadReportText(
  caseFile: CaseFile,
  summary: DownloadSummary,
  conversionOptions: ConversionOptions
): string {
  const lines: string[] = [
    '============================================================',
    'UYAP VATANDAŞ PORTAL — TOPLU EVRAK İNDİRME RAPORU',
    '============================================================',
    `Mahkeme / Birim : ${caseFile.mahkemeAdi}`,
    `Esas / Dosya No : ${caseFile.esasNo}`,
    `Dosya ID        : ${caseFile.dosyaId}`,
    `Dönüştürme Modu : ${modeLabel(conversionOptions.mode)}`,
    `Başlangıç       : ${summary.startedAt}`,
    `Bitiş           : ${summary.finishedAt ?? new Date().toISOString()}`,
    '------------------------------------------------------------',
    `Toplam Evrak    : ${summary.total}`,
    `İndirilen       : ${summary.downloaded}`,
    `Önbellekten     : ${summary.cached ?? 0}`,
    `PDF'e Çevrilen  : ${summary.converted}`,
    `Atlanan (Eski)  : ${summary.skipped}`,
    `UYAP'ta Yok     : ${summary.notUploaded ?? 0}`,
    `Hatalı / Sorun  : ${summary.failed}`,
    '============================================================',
    '',
  ];

  const problemEntries = summary.entries.filter(
    (e) => e.status === 'failed' || e.status === 'not_uploaded'
  );
  if (problemEntries.length > 0) {
    lines.push('BAŞARISIZ / ATLANAN / UYAPTA YÜKLENMEMİŞ EVRAKLAR:');
    lines.push('------------------------------------------------------------');
    for (const e of problemEntries) {
      lines.push(
        `[${statusLabel(e.status)}] ${e.name} (evrakId=${e.evrakId})${e.reason ? ' — ' + e.reason : ''}`
      );
    }
    lines.push('');
  }

  lines.push('TÜM İŞLEM KAYITLARI:');
  lines.push('------------------------------------------------------------');
  for (const e of summary.entries) {
    lines.push(
      `[${statusLabel(e.status)}] ${e.name} (evrakId=${e.evrakId})${e.relativePath ? ' -> ' + e.relativePath : ''}${e.reason ? ' | ' + e.reason : ''}`
    );
  }
  lines.push('');

  return lines.join('\r\n');
}

export function parseManifestJson(text: string): DownloadManifest {
  const raw = JSON.parse(text) as Partial<DownloadManifest>;
  if (!raw || typeof raw !== 'object') {
    throw new Error('Geçersiz manifest JSON yapısı.');
  }
  if (!raw.dosyaId || !Array.isArray(raw.downloadedEvrakIds)) {
    throw new Error('Manifest dosyasında dosyaId veya downloadedEvrakIds eksik.');
  }

  return {
    version: Number(raw.version ?? 1),
    dosyaId: String(raw.dosyaId),
    mahkemeAdi: String(raw.mahkemeAdi ?? ''),
    esasNo: String(raw.esasNo ?? ''),
    exportedAt: String(raw.exportedAt ?? new Date().toISOString()),
    downloadedEvrakIds: raw.downloadedEvrakIds.map((id) => String(id)),
    items: Array.isArray(raw.items) ? raw.items : [],
  };
}

export async function parseManifestFromFile(file: File): Promise<DownloadManifest> {
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.zip')) {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const manifestEntry = Object.entries(zip.files).find(([name, entry]) => {
      if (entry.dir) return false;
      const base = name.split('/').pop()?.toLowerCase();
      return base === MANIFEST_FILE_NAME;
    });
    if (!manifestEntry) {
      throw new Error(`ZIP arşivi içinde ${MANIFEST_FILE_NAME} bulunamadı.`);
    }
    const text = await manifestEntry[1].async('text');
    return parseManifestJson(text);
  }

  const text = await file.text();
  return parseManifestJson(text);
}

/**
 * Önbellekteki indirilen evrakları seçili klasör hiyerarşisine göre yerleştirir,
 * dönüştürme moduna göre (UDF/TIFF -> PDF) çevirir, `_manifest.json` ve
 * `_indirme_raporu.txt` dosyalarını hazırlar.
 */
export async function prepareCaseArchiveEntries(
  params: PrepareArchiveParams
): Promise<PreparedArchiveResult> {
  const {
    caseFile,
    documents,
    cachedRecords,
    conversionOptions,
    onConvertProgress,
  } = params;
  const convertFn = params.convertFn ?? requestPdfConversion;

  const docById = new Map<string, DocumentNode>();
  for (const d of documents) {
    if (!d.isFolder && d.evrakId) {
      docById.set(d.evrakId, d);
    }
  }

  const rootFolder = buildCaseRootFolder(caseFile.mahkemeAdi, caseFile.esasNo);
  const archiveFileName = `${sanitizeSegment(rootFolder, 100)}.zip`;
  const dedup = new PathDeduplicator(210);
  const entries: PackageEntry[] = [];
  const manifestItems: ManifestItem[] = [];
  const downloadedEvrakIds: string[] = [];

  const updatedEntries: DownloadReportEntry[] = [...params.summary.entries];
  let convertedCount = 0;
  let extraFailed = 0;

  // Dönüştürülecek toplam dosya sayısı (ilerleme göstergesi için)
  const convertibleTotal =
    conversionOptions.mode === 'original_only'
      ? 0
      : cachedRecords.filter((rec) => getConvertibleFormat(rec.extension) !== null).length;
  let convertibleIndex = 0;

  for (const rec of cachedRecords) {
    const doc = docById.get(rec.evrakId);
    const originalBytes = new Uint8Array(rec.bytes);
    const ext = rec.extension || 'bin';
    const rawOriginalPath = buildDocumentRelativePath({
      mahkemeAdi: caseFile.mahkemeAdi,
      esasNo: caseFile.esasNo,
      folderPath: doc?.folderPath,
      evrakTuru: doc?.evrakTuru || 'Genel',
      tarih: doc?.tarih,
      evrakAdi: doc?.name || rec.fileName || 'Evrak',
      evrakId: rec.evrakId,
      evrakNo: doc?.evrakNo,
      extension: ext,
      attachmentSuffix: doc?.isAttachment ? 'Ek' : undefined,
    });

    const sourceFormat = getConvertibleFormat(ext);
    const shouldConvert =
      sourceFormat !== null && conversionOptions.mode !== 'original_only';

    let finalPrimaryPath = '';
    let convertedOk = false;

    if (conversionOptions.mode === 'original_only' || !shouldConvert) {
      finalPrimaryPath = dedup.reserve(rawOriginalPath);
      entries.push({ relativePath: finalPrimaryPath, bytes: originalBytes });

      // original_and_pdf + PDF/ alt klasöründe zaten .pdf gelen belgeleri de aynala
      // (böylece PDF/ klasörü tüm davanın eksiksiz PDF kopyasını içerir).
      if (
        conversionOptions.mode === 'original_and_pdf' &&
        conversionOptions.pdfSubfolder &&
        ext.toLowerCase() === 'pdf'
      ) {
        const mirrorPath = dedup.reserve(makePdfSubfolderPath(finalPrimaryPath));
        entries.push({ relativePath: mirrorPath, bytes: originalBytes });
      }
    } else if (conversionOptions.mode === 'pdf_only') {
      convertibleIndex++;
      onConvertProgress?.(convertibleIndex, convertibleTotal, doc?.name || rec.fileName);

      const conv = await convertFn({
        sourceFormat,
        fileName: doc?.name || rec.fileName,
        bytes: originalBytes,
        addEsignNote: conversionOptions.addEsignNote,
      });

      if (conv.ok && conv.pdfBytes) {
        const pdfPath = dedup.reserve(replaceExtension(rawOriginalPath, 'pdf'));
        entries.push({ relativePath: pdfPath, bytes: conv.pdfBytes });
        finalPrimaryPath = pdfPath;
        convertedOk = true;
        convertedCount++;
        updatedEntries.push({
          evrakId: rec.evrakId,
          name: doc?.name || rec.fileName,
          relativePath: pdfPath,
          status: 'converted',
          reason: conv.hasEsign
            ? 'PDF oluşturuldu (e-imza notu eklendi).'
            : 'PDF oluşturuldu.',
        });
      } else {
        // Hata toleransı: dönüşüm başarısızsa orijinal dosyayı koru ve rapora yaz
        finalPrimaryPath = dedup.reserve(rawOriginalPath);
        entries.push({ relativePath: finalPrimaryPath, bytes: originalBytes });
        extraFailed++;
        updatedEntries.push({
          evrakId: rec.evrakId,
          name: doc?.name || rec.fileName,
          relativePath: finalPrimaryPath,
          status: 'failed',
          reason: `PDF dönüşümü başarısız, orijinal dosya korundu: ${conv.error || 'Bilinmeyen hata'}`,
        });
      }
    } else {
      // original_and_pdf
      finalPrimaryPath = dedup.reserve(rawOriginalPath);
      entries.push({ relativePath: finalPrimaryPath, bytes: originalBytes });

      convertibleIndex++;
      onConvertProgress?.(convertibleIndex, convertibleTotal, doc?.name || rec.fileName);

      const conv = await convertFn({
        sourceFormat,
        fileName: doc?.name || rec.fileName,
        bytes: originalBytes,
        addEsignNote: conversionOptions.addEsignNote,
      });

      if (conv.ok && conv.pdfBytes) {
        const candidatePdf = conversionOptions.pdfSubfolder
          ? makePdfSubfolderPath(finalPrimaryPath)
          : replaceExtension(finalPrimaryPath, 'pdf');
        const pdfPath = dedup.reserve(candidatePdf);
        entries.push({ relativePath: pdfPath, bytes: conv.pdfBytes });
        convertedOk = true;
        convertedCount++;
        updatedEntries.push({
          evrakId: rec.evrakId,
          name: doc?.name || rec.fileName,
          relativePath: pdfPath,
          status: 'converted',
          reason: conv.hasEsign
            ? 'Orijinal korundu, e-imza notlu PDF eklendi.'
            : 'Orijinal korundu, PDF kopya eklendi.',
        });
      } else {
        extraFailed++;
        updatedEntries.push({
          evrakId: rec.evrakId,
          name: doc?.name || rec.fileName,
          relativePath: finalPrimaryPath,
          status: 'failed',
          reason: `PDF kopyası oluşturulamadı (orijinal korundu): ${conv.error || 'Bilinmeyen hata'}`,
        });
      }
    }

    downloadedEvrakIds.push(rec.evrakId);
    manifestItems.push({
      evrakId: rec.evrakId,
      relativePath: finalPrimaryPath,
      hash: rec.sha256,
      convertedToPdf: convertedOk,
    });
  }

  const finalSummary: DownloadSummary = {
    ...params.summary,
    converted: convertedCount,
    failed: params.summary.failed + extraFailed,
    finishedAt: params.summary.finishedAt ?? new Date().toISOString(),
    entries: updatedEntries,
  };

  const manifest: DownloadManifest = {
    version: 1,
    dosyaId: caseFile.dosyaId,
    mahkemeAdi: caseFile.mahkemeAdi,
    esasNo: caseFile.esasNo,
    exportedAt: new Date().toISOString(),
    downloadedEvrakIds,
    items: manifestItems,
  };

  const encoder = new TextEncoder();
  entries.push({
    relativePath: MANIFEST_FILE_NAME,
    bytes: encoder.encode(JSON.stringify(manifest, null, 2)),
  });
  entries.push({
    relativePath: REPORT_FILE_NAME,
    bytes: encoder.encode(buildDownloadReportText(caseFile, finalSummary, conversionOptions)),
  });

  return {
    entries,
    manifest,
    summary: finalSummary,
    archiveFileName,
  };
}

function createZipInstance(entries: PackageEntry[]): JSZip {
  const zip = new JSZip();
  for (const entry of entries) {
    const ext = entry.relativePath.split('.').pop()?.toLowerCase() ?? '';
    const isAlreadyCompressed = ALREADY_COMPRESSED_EXT.has(ext);
    zip.file(entry.relativePath, entry.bytes, {
      compression: isAlreadyCompressed ? 'STORE' : 'DEFLATE',
      compressionOptions: isAlreadyCompressed ? undefined : { level: 6 },
    });
  }
  return zip;
}

export async function buildZipUint8Array(entries: PackageEntry[]): Promise<Uint8Array> {
  const zip = createZipInstance(entries);
  return zip.generateAsync({ type: 'uint8array' });
}

export async function buildZipBlob(entries: PackageEntry[]): Promise<Blob> {
  const zip = createZipInstance(entries);
  return zip.generateAsync({ type: 'blob' });
}

async function writeEntriesToDirectory(
  rootHandle: FileSystemDirectoryHandle,
  entries: PackageEntry[]
): Promise<void> {
  for (const entry of entries) {
    const segments = entry.relativePath.split('/').filter(Boolean);
    if (segments.length === 0) continue;

    let currentDir = rootHandle;
    for (let i = 0; i < segments.length - 1; i++) {
      currentDir = await currentDir.getDirectoryHandle(segments[i], { create: true });
    }

    const fileName = segments[segments.length - 1];
    const fileHandle = await currentDir.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    const copy = new Uint8Array(entry.bytes.byteLength);
    copy.set(entry.bytes);
    await writable.write(copy);
    await writable.close();
  }
}

async function triggerBlobDownload(blob: Blob, fileName: string): Promise<void> {
  const url = URL.createObjectURL(blob);
  try {
    if (typeof chrome !== 'undefined' && chrome.downloads?.download) {
      await chrome.downloads.download({
        url,
        filename: fileName,
        saveAs: false,
      });
      setTimeout(() => URL.revokeObjectURL(url), 120_000);
      return;
    }

    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

export async function packageCaseArchive(request: PackageRequest): Promise<void> {
  if (request.outputMode === 'filesystem') {
    if (!request.directoryHandle) {
      throw new Error('Yerel klasör seçilmedi.');
    }
    await writeEntriesToDirectory(request.directoryHandle, request.entries);
    return;
  }

  const blob = await buildZipBlob(request.entries);
  await triggerBlobDownload(blob, request.archiveFileName);
}
