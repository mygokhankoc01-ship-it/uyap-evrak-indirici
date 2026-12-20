export type DetectedFileKind =
  | 'pdf'
  | 'zip_or_udf'
  | 'tiff'
  | 'jpeg'
  | 'png'
  | 'gif'
  | 'ole2'
  | 'rtf'
  | 'html_document'
  | 'html_error'
  | 'unknown';

export type ValidationStatus =
  | 'valid'
  | 'empty'
  | 'session_expired'
  | 'error_page'
  | 'not_uploaded_in_uyap'
  | 'unknown';

export interface MagicByteValidationOptions {
  contentType?: string;
  contentDisposition?: string;
  mimeHint?: string;
}

export interface MagicByteValidationResult {
  kind: DetectedFileKind;
  status: ValidationStatus;
  extension: string;
  isValidDocument: boolean;
  isSessionExpiredHtml: boolean;
  isNotUploaded: boolean;
  needsSessionVerification: boolean;
  reason?: string;
}

const ALLOWED_EXTENSIONS = new Set([
  'pdf',
  'udf',
  'tif',
  'jpg',
  'png',
  'gif',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'xml',
  'html',
  'txt',
  'zip',
  'rtf',
]);

const MIME_TO_EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/tiff': 'tif',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/rtf': 'rtf',
  'text/rtf': 'rtf',
  'text/xml': 'xml',
  'application/xml': 'xml',
  'text/html': 'html',
  'text/plain': 'txt',
};

export function normalizeExtension(raw?: string): string | null {
  if (!raw) return null;
  const lower = raw.trim().replace(/^\.+/, '').toLowerCase();
  if (lower === 'tiff') return 'tif';
  if (lower === 'jpeg') return 'jpg';
  if (lower === 'htm') return 'html';
  return ALLOWED_EXTENSIONS.has(lower) ? lower : null;
}

export function detectExtensionFromContentDisposition(
  contentDisposition?: string
): string | null {
  if (!contentDisposition) return null;

  const utf8Match = contentDisposition.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  const plainMatch = contentDisposition.match(/filename\s*=\s*"?([^";]+)"?/i);
  const rawName = utf8Match?.[1] ?? plainMatch?.[1];
  if (!rawName) return null;

  let decoded = rawName.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Bozuk percent-encoding varsa ham haliyle devam et
  }

  const extMatch = decoded.match(/\.([A-Za-z0-9]{2,5})$/);
  return extMatch ? normalizeExtension(extMatch[1]) : null;
}

export function detectSignature(bytes: Uint8Array): DetectedFileKind {
  if (bytes.length < 2) return 'unknown';

  // PDF: %PDF
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46
  ) {
    return 'pdf';
  }

  // ZIP / UDF / DOCX / XLSX: PK\x03\x04, PK\x05\x06, PK\x07\x08
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  ) {
    return 'zip_or_udf';
  }

  // TIFF (II*\0, MM\0*, BigTIFF II+\0, MM\0+)
  if (bytes.length >= 4) {
    const isLittleTiff =
      bytes[0] === 0x49 &&
      bytes[1] === 0x49 &&
      ((bytes[2] === 0x2a && bytes[3] === 0x00) ||
        (bytes[2] === 0x2b && bytes[3] === 0x00));
    const isBigTiff =
      bytes[0] === 0x4d &&
      bytes[1] === 0x4d &&
      ((bytes[2] === 0x00 && bytes[3] === 0x2a) ||
        (bytes[2] === 0x00 && bytes[3] === 0x2b));
    if (isLittleTiff || isBigTiff) {
      return 'tiff';
    }
  }

  // JPEG
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }

  // PNG
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png';
  }

  // GIF
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return 'gif';
  }

  // OLE2 (legacy .doc / .xls)
  if (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  ) {
    return 'ole2';
  }

  // RTF
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x7b &&
    bytes[1] === 0x5c &&
    bytes[2] === 0x72 &&
    bytes[3] === 0x74 &&
    bytes[4] === 0x66
  ) {
    return 'rtf';
  }

  return 'unknown';
}

function skipLeadingWhitespaceAndBom(bytes: Uint8Array): number {
  let i = 0;
  while (i < bytes.length && i < 64) {
    const b = bytes[i];
    if (b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09 || b === 0xef || b === 0xbb || b === 0xbf) {
      i++;
      continue;
    }
    break;
  }
  return i;
}

function decodeHeadText(bytes: Uint8Array, limit = 4096): string {
  const slice = bytes.subarray(0, Math.min(bytes.length, limit));
  return new TextDecoder('utf-8', { fatal: false }).decode(slice);
}

function looksLikeHtml(bytes: Uint8Array, contentType?: string): boolean {
  const cleanType = (contentType || '').split(';')[0].trim().toLowerCase();
  if (cleanType === 'text/html' || cleanType === 'application/xhtml+xml') {
    return true;
  }
  const idx = skipLeadingWhitespaceAndBom(bytes);
  if (idx >= bytes.length || bytes[idx] !== 0x3c) {
    return false;
  }
  const snippet = decodeHeadText(bytes.subarray(idx), 256).toLowerCase();
  return (
    snippet.startsWith('<!doctype html') ||
    snippet.startsWith('<html') ||
    snippet.startsWith('<head') ||
    snippet.startsWith('<body') ||
    snippet.startsWith('<script') ||
    snippet.startsWith('<error') ||
    snippet.startsWith('<div')
  );
}

function isSessionExpiredText(text: string): boolean {
  const lower = text.toLocaleLowerCase('tr-TR');
  if (lower.includes('nosession')) return true;
  if (lower.includes('oturumunuz sonlan') || lower.includes('oturum süresi') || lower.includes('oturumunuz kapatıl')) {
    return true;
  }
  if (lower.includes('/main/index.jsp') && /giriş|login|e-devlet/i.test(text)) {
    return true;
  }
  const titleMatch = text.match(/<title[^>]*>([^<]*)<\/title>/i);
  if (titleMatch && /giriş|login|oturum/i.test(titleMatch[1])) {
    return true;
  }
  return false;
}

function isErrorPageText(text: string): boolean {
  if (/<error[\s>]/i.test(text)) return true;
  const titleMatch = text.match(/<title[^>]*>([^<]*)<\/title>/i);
  if (titleMatch && /hata|error|bilişim sistemi/i.test(titleMatch[1])) {
    return true;
  }
  return /beklenmeyen bir hata|bir hata oluştu|yetkiniz bulunma|sistem hatası|erişim engellendi/i.test(text);
}

/**
 * Sunucudan dönen evrak yanıtını Content-Type, Content-Disposition ve ilk bayt
 * (magic bytes) üzerinden doğrular; oturum düştü/hata sayfası ve "UYAP'ta yüklenmemiş"
 * yanıtlarını gerçek belgelerden ayırır.
 */
export function validateDocumentBytes(
  bytes: Uint8Array,
  optionsOrContentType?: MagicByteValidationOptions | string
): MagicByteValidationResult {
  const options: MagicByteValidationOptions =
    typeof optionsOrContentType === 'string'
      ? { contentType: optionsOrContentType }
      : (optionsOrContentType ?? {});

  if (!bytes || bytes.length === 0) {
    return {
      kind: 'unknown',
      status: 'empty',
      extension: 'bin',
      isValidDocument: false,
      isSessionExpiredHtml: false,
      isNotUploaded: false,
      needsSessionVerification: false,
      reason: 'Sunucudan boş yanıt döndü.',
    };
  }

  const cleanContentType = (options.contentType || '').split(';')[0].trim().toLowerCase();
  const cdExt = detectExtensionFromContentDisposition(options.contentDisposition);
  const mimeHintExt = normalizeExtension(options.mimeHint);
  const contentTypeExt = MIME_TO_EXT[cleanContentType] ?? null;
  const signature = detectSignature(bytes);

  if (signature === 'pdf') {
    return {
      kind: 'pdf',
      status: 'valid',
      extension: 'pdf',
      isValidDocument: true,
      isSessionExpiredHtml: false,
      isNotUploaded: false,
      needsSessionVerification: false,
    };
  }

  if (signature === 'zip_or_udf') {
    let ext = 'udf';
    if (cdExt && (cdExt === 'docx' || cdExt === 'xlsx' || cdExt === 'zip' || cdExt === 'udf')) {
      ext = cdExt;
    } else if (contentTypeExt === 'docx' || contentTypeExt === 'xlsx') {
      ext = contentTypeExt;
    } else if (mimeHintExt === 'docx' || mimeHintExt === 'xlsx' || mimeHintExt === 'zip') {
      ext = mimeHintExt;
    }
    return {
      kind: 'zip_or_udf',
      status: 'valid',
      extension: ext,
      isValidDocument: true,
      isSessionExpiredHtml: false,
      isNotUploaded: false,
      needsSessionVerification: false,
    };
  }

  if (signature === 'tiff') {
    return {
      kind: 'tiff',
      status: 'valid',
      extension: 'tif',
      isValidDocument: true,
      isSessionExpiredHtml: false,
      isNotUploaded: false,
      needsSessionVerification: false,
    };
  }

  if (signature === 'jpeg') {
    return {
      kind: 'jpeg',
      status: 'valid',
      extension: 'jpg',
      isValidDocument: true,
      isSessionExpiredHtml: false,
      isNotUploaded: false,
      needsSessionVerification: false,
    };
  }

  if (signature === 'png') {
    return {
      kind: 'png',
      status: 'valid',
      extension: 'png',
      isValidDocument: true,
      isSessionExpiredHtml: false,
      isNotUploaded: false,
      needsSessionVerification: false,
    };
  }

  if (signature === 'gif') {
    return {
      kind: 'gif',
      status: 'valid',
      extension: 'gif',
      isValidDocument: true,
      isSessionExpiredHtml: false,
      isNotUploaded: false,
      needsSessionVerification: false,
    };
  }

  if (signature === 'ole2') {
    const ext = cdExt === 'xls' || contentTypeExt === 'xls' ? 'xls' : 'doc';
    return {
      kind: 'ole2',
      status: 'valid',
      extension: ext,
      isValidDocument: true,
      isSessionExpiredHtml: false,
      isNotUploaded: false,
      needsSessionVerification: false,
    };
  }

  if (signature === 'rtf') {
    return {
      kind: 'rtf',
      status: 'valid',
      extension: 'rtf',
      isValidDocument: true,
      isSessionExpiredHtml: false,
      isNotUploaded: false,
      needsSessionVerification: false,
    };
  }

  // HTML / XML / düz metin yanıtları
  if (looksLikeHtml(bytes, cleanContentType)) {
    const text = decodeHeadText(bytes, 4096);
    if (isSessionExpiredText(text)) {
      return {
        kind: 'html_error',
        status: 'session_expired',
        extension: 'html',
        isValidDocument: false,
        isSessionExpiredHtml: true,
        isNotUploaded: false,
        needsSessionVerification: false,
        reason: 'UYAP oturumu düştü; yeniden giriş yapmanız gerekiyor.',
      };
    }

    if (isErrorPageText(text)) {
      return {
        kind: 'html_error',
        status: 'error_page',
        extension: 'html',
        isValidDocument: false,
        isSessionExpiredHtml: false,
        isNotUploaded: false,
        needsSessionVerification: false,
        reason: 'UYAP belge yerine hata sayfası döndürdü.',
      };
    }

    // Bazı UYAP belgeleri (Vekalet Pulu Makbuzu, 89-1 Cevabı vb.) zaten HTML'dir.
    // Çağıran motor oturumun gerçekten açık olduğunu ayrıca doğrulamalıdır.
    return {
      kind: 'html_document',
      status: 'valid',
      extension: 'html',
      isValidDocument: true,
      isSessionExpiredHtml: false,
      isNotUploaded: false,
      needsSessionVerification: true,
    };
  }

  // Küçük düz metin yanıtları genellikle UYAP uyarı mesajlarıdır.
  if (bytes.length < 2048) {
    const text = decodeHeadText(bytes, 2048).trim();
    if (/nosession/i.test(text) || isSessionExpiredText(text)) {
      return {
        kind: 'html_error',
        status: 'session_expired',
        extension: 'txt',
        isValidDocument: false,
        isSessionExpiredHtml: true,
        isNotUploaded: false,
        needsSessionVerification: false,
        reason: 'UYAP oturumu düştü; yeniden giriş yapmanız gerekiyor.',
      };
    }
    if (/yüklenmemiş/i.test(text)) {
      return {
        kind: 'unknown',
        status: 'not_uploaded_in_uyap',
        extension: 'txt',
        isValidDocument: false,
        isSessionExpiredHtml: false,
        isNotUploaded: true,
        needsSessionVerification: false,
        reason: text.slice(0, 200),
      };
    }
    if (
      !cdExt &&
      !cleanContentType.startsWith('application/octet-stream') &&
      /[a-zçğıöşü]{3,}\s+[a-zçğıöşü]{3,}/i.test(text) &&
      (isErrorPageText(text) || /bulunamadı|boyutu çok büyük|hata|uyarı/i.test(text))
    ) {
      return {
        kind: 'unknown',
        status: 'error_page',
        extension: 'txt',
        isValidDocument: false,
        isSessionExpiredHtml: false,
        isNotUploaded: false,
        needsSessionVerification: false,
        reason: text.slice(0, 200),
      };
    }
  }

  const fallbackExt = cdExt ?? contentTypeExt ?? mimeHintExt ?? 'bin';
  return {
    kind: 'unknown',
    status: 'valid',
    extension: fallbackExt,
    isValidDocument: true,
    isSessionExpiredHtml: false,
    isNotUploaded: false,
    needsSessionVerification: false,
  };
}
