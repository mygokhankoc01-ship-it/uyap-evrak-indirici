const WINDOWS_RESERVED_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);

export interface NamingInput {
  mahkemeAdi: string;
  esasNo: string;
  evrakTuru?: string;
  folderPath?: string[];
  tarih?: string;
  evrakAdi: string;
  evrakId: string;
  evrakNo?: string;
  extension: string;
  parentFolder?: string;
  attachmentSuffix?: string;
}

/**
 * Windows/macOS için geçersiz karakterleri temizler, Türkçe karakterleri korur,
 * kontrol karakterlerini kaldırır ve ayrılmış Windows adlarına ön ek ekler.
 */
export function sanitizeSegment(input: string, maxLen = 90): string {
  let cleaned = String(input || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[. ]+|[. ]+$/g, '');

  if (!cleaned) {
    cleaned = 'adsiz';
  }

  const upper = cleaned.toUpperCase();
  const baseUpper = upper.split('.')[0];
  if (WINDOWS_RESERVED_NAMES.has(upper) || WINDOWS_RESERVED_NAMES.has(baseUpper)) {
    cleaned = `_${cleaned}`;
  }

  if (cleaned.length > maxLen) {
    cleaned = cleaned.slice(0, maxLen).replace(/[. ]+$/g, '').trim();
    if (!cleaned) {
      cleaned = 'adsiz';
    }
  }

  return cleaned;
}

/**
 * DD/MM/YYYY, DD.MM.YYYY veya YYYY-MM-DD tarih bilgisini YYYY-MM-DD biçimine çevirir.
 */
export function formatIsoDate(dateStr?: string): string {
  if (!dateStr) return '';
  const text = String(dateStr).trim();

  const isoMatch = text.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }

  const trMatch = text.match(/(\d{2})[./](\d{2})[./](\d{4})/);
  if (trMatch) {
    return `${trMatch[3]}-${trMatch[2]}-${trMatch[1]}`;
  }

  return '';
}

function shortFnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Dosya adı son eki için kısa, okunabilir ve çakışmaya dayanıklı kimlik üretir:
 * - Birim Evrak No varsa onu kullanır.
 * - Kısa ve temiz evrakId değerlerini (<= 16 karakter) olduğu gibi korur.
 * - UYAP'ın 40–64 karakterlik şifreli ID'leri için 8 karakterlik deterministik özet üretir.
 */
export function buildShortIdTag(evrakId: string, evrakNo?: string): string {
  if (evrakNo && evrakNo.trim()) {
    return sanitizeSegment(evrakNo.trim(), 20);
  }
  const raw = String(evrakId || '0').trim();
  if (raw.length <= 16 && /^[A-Za-z0-9_-]+$/.test(raw)) {
    return raw;
  }
  return shortFnv1aHex(raw);
}

/**
 * Dosya adı gövdesindeki tekrarlı tarih parçalarını (ör. `27/10/2026`, `27_10_2026`)
 * başında zaten `YYYY-MM-DD_` varsa temizler.
 */
export function cleanDocumentTitle(evrakAdi: string, hasIsoPrefix: boolean): string {
  let title = String(evrakAdi || 'Evrak').trim();
  if (hasIsoPrefix) {
    title = title
      .replace(/\s*\b\d{2}[./_]\d{2}[./_]\d{4}\b\s*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return sanitizeSegment(title || 'Evrak', 80);
}

/**
 * Klasör segmentinden UYAP'ın eklediği sondaki adet sayısını temizler:
 * - `Ara Karar Evrakı (2)` -> `Ara Karar Evrakı`
 * - `Reddiyat Fişi (Posta Reddiyat) (4)` -> `Reddiyat Fişi (Posta Reddiyat)`
 */
export function stripFolderCountSuffix(folderName: string): string {
  const stripped = String(folderName || '').replace(/\s*\(\d+\)\s*$/, '').trim();
  return stripped || String(folderName || '').trim();
}

function isVirtualWrapperFolder(name: string): boolean {
  const lower = name.toLocaleLowerCase('tr-TR').trim();
  if (lower === 'tüm evraklar' || lower === 'tum evraklar') return true;
  if (lower.includes('son 20') && lower.includes('evrak')) return true;
  return false;
}

function isDuplicateCaseRootFolder(
  folderName: string,
  mahkemeAdi: string,
  esasNo: string
): boolean {
  const norm = (s: string) =>
    s
      .toLocaleLowerCase('tr-TR')
      .replace(/[\\/:*?"<>|_\s.-]+/g, ' ')
      .trim();

  const fNorm = norm(folderName);
  const mNorm = norm(mahkemeAdi);
  const eNorm = norm(esasNo);
  if (!fNorm) return false;
  if (mNorm && fNorm.includes(mNorm) && (!eNorm || fNorm.includes(eNorm))) {
    return true;
  }
  return false;
}

/**
 * UYAP ağaç yolunu temizler: tekrarlı mahkeme/esas kökünü, "Tüm Evraklar" sanal
 * sarmalayıcısını ve sondaki adet parantezlerini kaldırır.
 */
export function normalizeFolderPath(
  rawFolders: string[],
  mahkemeAdi: string,
  esasNo: string
): string[] {
  const cleaned: string[] = [];
  for (let i = 0; i < rawFolders.length; i++) {
    const raw = String(rawFolders[i] || '').trim();
    if (!raw) continue;
    if (i === 0 && isDuplicateCaseRootFolder(raw, mahkemeAdi, esasNo)) {
      continue;
    }
    if (isVirtualWrapperFolder(raw)) {
      continue;
    }
    const withoutCount = stripFolderCountSuffix(raw);
    const seg = sanitizeSegment(withoutCount, 60);
    if (seg) {
      cleaned.push(seg);
    }
  }
  return cleaned;
}

/**
 * `{MahkemeAdi}_{EsasNo}` kök klasör adını üretir. `esasNo` asla kesilmez;
 * toplam uzunluk gerekirse yalnızca `mahkemeAdi` kısaltılarak sınırlandırılır.
 */
export function buildCaseRootFolder(mahkemeAdi: string, esasNo: string): string {
  const safeCaseNo = sanitizeSegment(esasNo || 'Dosya', 30);
  const maxCourtLen = Math.max(12, 60 - safeCaseNo.length - 1);
  const safeCourt = sanitizeSegment(mahkemeAdi || 'Mahkeme', maxCourtLen);
  return `${safeCourt}_${safeCaseNo}`;
}

function fitFileNameWithSuffix(
  prefixBody: string,
  requiredSuffix: string,
  maxFileNameLen: number
): string {
  const full = `${prefixBody}${requiredSuffix}`;
  if (full.length <= maxFileNameLen) {
    return full;
  }

  const allowedBodyLen = maxFileNameLen - requiredSuffix.length;
  if (allowedBodyLen <= 0) {
    return requiredSuffix.slice(0, Math.max(1, maxFileNameLen));
  }

  const trimmedBody = prefixBody
    .slice(0, allowedBodyLen)
    .replace(/[_\s.-]+$/g, '')
    .trim();

  return trimmedBody ? `${trimmedBody}${requiredSuffix}` : requiredSuffix.slice(0, maxFileNameLen);
}

/**
 * `{MahkemeAdi}_{EsasNo}/{folderPath}/{YYYY-MM-DD}_{EvrakAdi}_{KisaId}.{uzanti}`
 * yapısında güvenli göreli yol üretir. Kök klasördeki `esasNo` hiçbir zaman kesilmez.
 */
export function buildDocumentRelativePath(
  input: NamingInput,
  maxPathLength = 210
): string {
  const root = buildCaseRootFolder(input.mahkemeAdi, input.esasNo);
  const rawFolders =
    input.folderPath && input.folderPath.length > 0
      ? input.folderPath
      : [input.evrakTuru || 'Genel'];

  const folders = normalizeFolderPath(rawFolders, input.mahkemeAdi, input.esasNo);
  if (folders.length === 0) {
    folders.push(sanitizeSegment(stripFolderCountSuffix(input.evrakTuru || 'Genel'), 60));
  }

  if (input.parentFolder) {
    folders.push(sanitizeSegment(stripFolderCountSuffix(input.parentFolder), 50));
  }

  const ext =
    String(input.extension || 'bin')
      .replace(/^\.+/, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '') || 'bin';

  const isoDate = formatIsoDate(input.tarih);
  const shortId = buildShortIdTag(input.evrakId, input.evrakNo);
  const attachmentPart = input.attachmentSuffix
    ? `_${sanitizeSegment(input.attachmentSuffix, 20)}`
    : '';
  const safeName = cleanDocumentTitle(input.evrakAdi, Boolean(isoDate));

  const requiredSuffix = `_${shortId}${attachmentPart}.${ext}`;
  const bodyPrefix = isoDate ? `${isoDate}_${safeName}` : safeName;

  let dirParts = [root, ...folders];
  let fileName = fitFileNameWithSuffix(bodyPrefix, requiredSuffix, 110);
  let fullPath = `${dirParts.join('/')}/${fileName}`;

  // Kök klasöre (dirParts[0]) dokunmadan önce yalnızca alt klasörleri kademeli kısalt
  if (fullPath.length > maxPathLength) {
    dirParts = dirParts.map((seg, idx) => (idx === 0 ? seg : sanitizeSegment(seg, 32)));
    fullPath = `${dirParts.join('/')}/${fileName}`;
  }

  if (fullPath.length > maxPathLength && dirParts.length > 2) {
    dirParts = dirParts.map((seg, idx) => (idx === 0 ? seg : sanitizeSegment(seg, 20)));
    fullPath = `${dirParts.join('/')}/${fileName}`;
  }

  // Hâlâ uzunsa dosya adı gövdesini kısalt (shortId + uzantı korunur)
  if (fullPath.length > maxPathLength) {
    const dirPrefix = `${dirParts.join('/')}/`;
    const availableForFile = Math.max(requiredSuffix.length + 1, maxPathLength - dirPrefix.length);
    fileName = fitFileNameWithSuffix(bodyPrefix, requiredSuffix, availableForFile);
    fullPath = `${dirPrefix}${fileName}`;
  }

  // Son çare: kök + son alt klasör (kök ve esasNo korunur)
  if (fullPath.length > maxPathLength && dirParts.length > 2) {
    const collapsedDirs = [dirParts[0], dirParts[dirParts.length - 1]];
    const dirPrefix = `${collapsedDirs.join('/')}/`;
    const availableForFile = Math.max(requiredSuffix.length, maxPathLength - dirPrefix.length);
    fileName = fitFileNameWithSuffix(bodyPrefix, requiredSuffix, availableForFile);
    fullPath = `${dirPrefix}${fileName}`;
  }

  return fullPath;
}

/**
 * Eski iskelet çağrılarıyla uyumluluk için takma ad.
 */
export const buildRelativeDocumentPath = buildDocumentRelativePath;

/**
 * Aynı arşiv içinde büyük/küçük harfe duyarsız (tr-TR) çakışmaları ` (2)`, ` (3)`
 * sonekleriyle benzersizleştirir.
 */
export class PathDeduplicator {
  private readonly used = new Set<string>();

  constructor(private readonly maxPathLength = 210) {}

  reserve(candidatePath: string): string {
    const normalizedKey = (p: string) => p.toLocaleLowerCase('tr-TR');
    if (!this.used.has(normalizedKey(candidatePath))) {
      this.used.add(normalizedKey(candidatePath));
      return candidatePath;
    }

    const lastSlash = candidatePath.lastIndexOf('/');
    const dir = lastSlash >= 0 ? candidatePath.slice(0, lastSlash + 1) : '';
    const fileName = lastSlash >= 0 ? candidatePath.slice(lastSlash + 1) : candidatePath;
    const dotIndex = fileName.lastIndexOf('.');
    const base = dotIndex > 0 ? fileName.slice(0, dotIndex) : fileName;
    const ext = dotIndex > 0 ? fileName.slice(dotIndex) : '';

    let counter = 2;
    while (counter < 10000) {
      const suffix = ` (${counter})${ext}`;
      const maxFileLen = Math.max(suffix.length + 1, this.maxPathLength - dir.length);
      const uniqueName = fitFileNameWithSuffix(base, suffix, maxFileLen);
      const candidate = `${dir}${uniqueName}`;
      if (!this.used.has(normalizedKey(candidate))) {
        this.used.add(normalizedKey(candidate));
        return candidate;
      }
      counter++;
    }

    throw new Error(`Dosya adı çakışması çözülemedi: ${candidatePath}`);
  }

  clear(): void {
    this.used.clear();
  }
}
