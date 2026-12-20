import { convertTiffToPdfWithMeta } from '../converters/tiffToPdf';
import { convertUdfToPdf } from '../converters/udfToPdf';
import type {
  ConvertToPdfPayload,
  ConvertToPdfResult,
  ExtensionMessage,
} from '../types/messages';
import { base64ToUint8Array, uint8ArrayToBase64 } from '../utils/base64';

// Bellek koruması için tüm PDF dönüştürme işlemleri concurrency: 1 kuyruk ile sırayla çalışır.
let queueTail: Promise<void> = Promise.resolve();

function enqueueConversion(payload: ConvertToPdfPayload): Promise<ConvertToPdfResult> {
  return new Promise<ConvertToPdfResult>((resolve) => {
    queueTail = queueTail
      .catch(() => {})
      .then(async () => {
        try {
          const inputBytes = base64ToUint8Array(payload.bytesBase64);

          if (payload.sourceFormat === 'udf') {
            const output = await convertUdfToPdf(inputBytes, {
              addEsignNote: payload.addEsignNote,
            });
            resolve({
              requestId: payload.requestId,
              ok: true,
              pdfBase64: uint8ArrayToBase64(output.pdfBytes),
              hasEsign: output.hasEsign,
              pageCount: output.pageCount,
            });
            return;
          }

          if (payload.sourceFormat === 'tiff') {
            const output = await convertTiffToPdfWithMeta(inputBytes);
            resolve({
              requestId: payload.requestId,
              ok: true,
              pdfBase64: uint8ArrayToBase64(output.pdfBytes),
              pageCount: output.pageCount,
            });
            return;
          }

          resolve({
            requestId: payload.requestId,
            ok: false,
            error: `Desteklenmeyen kaynak format: ${String(payload.sourceFormat)}`,
          });
        } catch (err) {
          resolve({
            requestId: payload.requestId,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      });
  });
}

chrome.runtime.onMessage.addListener(
  (message: ExtensionMessage, _sender, sendResponse) => {
    if (message.type === 'OFFSCREEN_CONVERT_TO_PDF') {
      enqueueConversion(message.payload)
        .then((result) => sendResponse({ ok: true, result }))
        .catch((err: unknown) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      return true;
    }
    return false;
  }
);
