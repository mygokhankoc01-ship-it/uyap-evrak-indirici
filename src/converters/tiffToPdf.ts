import { PDFDocument } from 'pdf-lib';
import * as UTIFRaw from 'utif';

const UTIF: typeof UTIFRaw =
  (UTIFRaw as unknown as { default?: typeof UTIFRaw }).default ?? UTIFRaw;

export interface TiffToPdfOptions {
  jpegQuality?: number;
  maxDimensionPx?: number;
}

export interface TiffToPdfOutput {
  pdfBytes: Uint8Array;
  pageCount: number;
}

const A4_WIDTH_PT = 595.28;
const MIN_PAGE_PT = 72;
const MAX_PAGE_PT = 2880;

// Standart IEEE CRC-32 (PNG chunk doğrulama için)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return out;
}

function concatUint8Arrays(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function deflateZlib(input: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') {
    throw new Error('Bu ortamda CompressionStream desteklenmiyor.');
  }
  const stream = new CompressionStream('deflate');
  const writer = stream.writable.getWriter();
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  await writer.write(copy);
  await writer.close();

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  return concatUint8Arrays(chunks);
}

/**
 * Node.js / canvas bulunmayan ortamlar için sıfır bağımlılıklı saf TS PNG kodlayıcı.
 */
async function encodeRgbaToPngFallback(
  rgba: Uint8Array,
  width: number,
  height: number
): Promise<Uint8Array> {
  const stride = width * 4;
  const raw = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type: None
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), rowStart + 1);
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const compressed = await deflateZlib(raw);
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  return concatUint8Arrays([
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', new Uint8Array(0)),
  ]);
}

async function encodeRgbaViaCanvas(
  rgba: Uint8Array,
  width: number,
  height: number,
  quality: number,
  maxDimensionPx: number
): Promise<{ format: 'jpeg' | 'png'; bytes: Uint8Array }> {
  const clamped = new Uint8ClampedArray(rgba.byteLength);
  clamped.set(rgba);

  const longestSide = Math.max(width, height);
  const scale = longestSide > maxDimensionPx ? maxDimensionPx / longestSide : 1;
  const targetW = Math.max(1, Math.round(width * scale));
  const targetH = Math.max(1, Math.round(height * scale));

  if (typeof OffscreenCanvas !== 'undefined') {
    const srcCanvas = new OffscreenCanvas(width, height);
    const srcCtx = srcCanvas.getContext('2d');
    if (srcCtx) {
      let dstCanvas: OffscreenCanvas | null = null;
      try {
        srcCtx.putImageData(new ImageData(clamped, width, height), 0, 0);
        let exportCanvas = srcCanvas;
        if (scale < 1) {
          dstCanvas = new OffscreenCanvas(targetW, targetH);
          const dstCtx = dstCanvas.getContext('2d');
          if (dstCtx) {
            dstCtx.imageSmoothingEnabled = true;
            dstCtx.imageSmoothingQuality = 'high';
            dstCtx.drawImage(srcCanvas, 0, 0, targetW, targetH);
            exportCanvas = dstCanvas;
          }
        }
        const blob = await exportCanvas.convertToBlob({
          type: 'image/jpeg',
          quality,
        });
        return {
          format: 'jpeg',
          bytes: new Uint8Array(await blob.arrayBuffer()),
        };
      } finally {
        // Belleği hemen serbest bırak
        srcCanvas.width = 1;
        srcCanvas.height = 1;
        if (dstCanvas) {
          dstCanvas.width = 1;
          dstCanvas.height = 1;
        }
      }
    }
  }

  if (typeof document !== 'undefined') {
    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = width;
    srcCanvas.height = height;
    const srcCtx = srcCanvas.getContext('2d');
    if (srcCtx) {
      let dstCanvas: HTMLCanvasElement | null = null;
      try {
        srcCtx.putImageData(new ImageData(clamped, width, height), 0, 0);
        let exportCanvas = srcCanvas;
        if (scale < 1) {
          dstCanvas = document.createElement('canvas');
          dstCanvas.width = targetW;
          dstCanvas.height = targetH;
          const dstCtx = dstCanvas.getContext('2d');
          if (dstCtx) {
            dstCtx.imageSmoothingEnabled = true;
            dstCtx.imageSmoothingQuality = 'high';
            dstCtx.drawImage(srcCanvas, 0, 0, targetW, targetH);
            exportCanvas = dstCanvas;
          }
        }
        const blob = await new Promise<Blob | null>((resolve) =>
          exportCanvas.toBlob(resolve, 'image/jpeg', quality)
        );
        if (blob) {
          return {
            format: 'jpeg',
            bytes: new Uint8Array(await blob.arrayBuffer()),
          };
        }
      } finally {
        srcCanvas.width = 1;
        srcCanvas.height = 1;
        if (dstCanvas) {
          dstCanvas.width = 1;
          dstCanvas.height = 1;
        }
      }
    }
  }

  return {
    format: 'png',
    bytes: await encodeRgbaToPngFallback(rgba, width, height),
  };
}

function readTiffResolution(ifd: UTIFRaw.IFD): { dpiX?: number; dpiY?: number } {
  const unitTag = ifd['t296'];
  const unit = Array.isArray(unitTag) ? Number(unitTag[0]) : 2; // 2 = inch, 3 = cm
  const xRes = ifd['t282'];
  const yRes = ifd['t283'];

  const parseRational = (val: unknown): number | undefined => {
    if (!Array.isArray(val) || val.length === 0) return undefined;
    const n = Number(val[0]);
    return Number.isFinite(n) && n > 10 && n < 2400 ? n : undefined;
  };

  let dpiX = parseRational(xRes);
  let dpiY = parseRational(yRes);

  if (unit === 3) {
    if (dpiX) dpiX *= 2.54;
    if (dpiY) dpiY *= 2.54;
  }
  return { dpiX, dpiY };
}

function computePageDimensionsPt(
  widthPx: number,
  heightPx: number,
  ifd: UTIFRaw.IFD
): { pageWidth: number; pageHeight: number } {
  const { dpiX, dpiY } = readTiffResolution(ifd);
  if (dpiX && dpiY) {
    const wPt = (widthPx / dpiX) * 72;
    const hPt = (heightPx / dpiY) * 72;
    if (wPt >= MIN_PAGE_PT && wPt <= MAX_PAGE_PT && hPt >= MIN_PAGE_PT && hPt <= MAX_PAGE_PT) {
      return { pageWidth: wPt, pageHeight: hPt };
    }
  }

  // DPI yoksa en-boy oranını koruyarak A4 genişliğine ölçekle
  const scale = A4_WIDTH_PT / widthPx;
  return {
    pageWidth: A4_WIDTH_PT,
    pageHeight: Math.max(MIN_PAGE_PT, heightPx * scale),
  };
}

/**
 * Çok sayfalı TIFF dosyasını RAM şişmesini önlemek için sayfaları sırayla (sequential)
 * işleyerek tek bir PDF belgesine dönüştürür.
 */
export async function convertTiffToPdfWithMeta(
  tiffBytes: Uint8Array,
  options?: TiffToPdfOptions
): Promise<TiffToPdfOutput> {
  if (!tiffBytes || tiffBytes.length < 8) {
    throw new Error('Geçersiz veya boş TIFF dosyası.');
  }

  const quality = Math.min(0.95, Math.max(0.4, options?.jpegQuality ?? 0.78));
  const maxDimensionPx = Math.max(600, options?.maxDimensionPx ?? 2200);
  const bufferCopy = new Uint8Array(tiffBytes.byteLength);
  bufferCopy.set(tiffBytes);
  const buffer = bufferCopy.buffer;

  let ifds: UTIFRaw.IFD[];
  try {
    ifds = UTIF.decode(buffer);
  } catch {
    throw new Error('TIFF başlığı çözümlenemedi.');
  }

  if (!ifds || ifds.length === 0) {
    throw new Error('TIFF dosyasında sayfa (IFD) bulunamadı.');
  }

  const pdfDoc = await PDFDocument.create();
  let pageCount = 0;

  for (const ifd of ifds) {
    UTIF.decodeImage(buffer, ifd, ifds);
    const width = ifd.width ?? 0;
    const height = ifd.height ?? 0;

    if (width <= 0 || height <= 0 || !ifd.data) {
      ifd.data = undefined;
      continue;
    }

    const rgba = UTIF.toRGBA8(ifd);
    // Ham piksel verisini hemen serbest bırak
    ifd.data = undefined;

    const encoded = await encodeRgbaViaCanvas(
      rgba,
      width,
      height,
      quality,
      maxDimensionPx
    );
    const image =
      encoded.format === 'jpeg'
        ? await pdfDoc.embedJpg(encoded.bytes)
        : await pdfDoc.embedPng(encoded.bytes);

    const { pageWidth, pageHeight } = computePageDimensionsPt(width, height, ifd);
    const page = pdfDoc.addPage([pageWidth, pageHeight]);
    page.drawImage(image, {
      x: 0,
      y: 0,
      width: pageWidth,
      height: pageHeight,
    });
    pageCount++;
  }

  if (pageCount === 0) {
    throw new Error('TIFF dosyasında dönüştürülebilir geçerli sayfa bulunamadı.');
  }

  const pdfBytes = await pdfDoc.save();
  return { pdfBytes, pageCount };
}

/**
 * Mevcut imza uyumluluğu için doğrudan PDF byte dizisi döndürür.
 */
export async function convertTiffToPdf(
  tiffBytes: Uint8Array,
  options?: TiffToPdfOptions
): Promise<Uint8Array> {
  const result = await convertTiffToPdfWithMeta(tiffBytes, options);
  return result.pdfBytes;
}
