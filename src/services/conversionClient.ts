import type {
  ConvertTargetFormat,
  ConvertToPdfResult,
  ExtensionMessage,
} from '../types/messages';
import { base64ToUint8Array, uint8ArrayToBase64 } from '../utils/base64';

export interface ConversionClientRequest {
  sourceFormat: ConvertTargetFormat;
  fileName: string;
  bytes: Uint8Array;
  addEsignNote: boolean;
}

export interface ConversionClientResponse {
  ok: boolean;
  pdfBytes?: Uint8Array;
  hasEsign?: boolean;
  pageCount?: number;
  error?: string;
}

/**
 * Side Panel'den Background Service Worker üzerinden Offscreen Document üzerindeki
 * `concurrency: 1` dönüştürme kuyruğuna UDF/TIFF -> PDF isteği gönderir.
 */
export async function requestPdfConversion(
  request: ConversionClientRequest
): Promise<ConversionClientResponse> {
  const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const message: ExtensionMessage = {
    type: 'CONVERT_TO_PDF_REQUEST',
    payload: {
      requestId,
      sourceFormat: request.sourceFormat,
      fileName: request.fileName,
      bytesBase64: uint8ArrayToBase64(request.bytes),
      addEsignNote: request.addEsignNote,
    },
  };

  const response = (await chrome.runtime.sendMessage(message)) as
    | { ok: true; result: ConvertToPdfResult }
    | { ok: false; error: string }
    | undefined;

  if (!response?.ok) {
    return {
      ok: false,
      error: response?.error || 'Offscreen dönüştürme servisinden yanıt alınamadı.',
    };
  }

  const res = response.result;
  if (!res.ok || !res.pdfBase64) {
    return {
      ok: false,
      error: res.error || 'PDF dönüşümü başarısız oldu.',
    };
  }

  return {
    ok: true,
    pdfBytes: base64ToUint8Array(res.pdfBase64),
    hasEsign: res.hasEsign,
    pageCount: res.pageCount,
  };
}
