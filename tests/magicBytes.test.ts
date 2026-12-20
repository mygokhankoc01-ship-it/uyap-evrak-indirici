import { describe, expect, it } from 'vitest';
import { validateDocumentBytes } from '../src/utils/magicBytes';

const enc = (text: string) => new TextEncoder().encode(text);

describe('magicBytes', () => {
  it('detects PDF signature', () => {
    const res = validateDocumentBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]));
    expect(res.kind).toBe('pdf');
    expect(res.extension).toBe('pdf');
    expect(res.isValidDocument).toBe(true);
  });

  it('detects ZIP/UDF signature and respects DOCX content-disposition', () => {
    const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
    const udfRes = validateDocumentBytes(zipBytes);
    expect(udfRes.kind).toBe('zip_or_udf');
    expect(udfRes.extension).toBe('udf');

    const docxRes = validateDocumentBytes(zipBytes, {
      contentDisposition: 'attachment; filename="dilekce.docx"',
    });
    expect(docxRes.extension).toBe('docx');
  });

  it('detects little-endian and big-endian TIFF signatures', () => {
    expect(validateDocumentBytes(new Uint8Array([0x49, 0x49, 0x2a, 0x00])).extension).toBe('tif');
    expect(validateDocumentBytes(new Uint8Array([0x4d, 0x4d, 0x00, 0x2a])).extension).toBe('tif');
  });

  it('flags session-expired HTML responses', () => {
    const html = enc('<html><head><title>Giriş</title></head><body>nosession</body></html>');
    const res = validateDocumentBytes(html, { contentType: 'text/html; charset=UTF-8' });
    expect(res.isValidDocument).toBe(false);
    expect(res.isSessionExpiredHtml).toBe(true);
    expect(res.status).toBe('session_expired');
  });

  it('flags UYAP error page responses', () => {
    const html = enc('<html><head><title>Hata</title></head><body>Beklenmeyen bir hata oluştu</body></html>');
    const res = validateDocumentBytes(html, { contentType: 'text/html' });
    expect(res.isValidDocument).toBe(false);
    expect(res.isSessionExpiredHtml).toBe(false);
    expect(res.status).toBe('error_page');
  });

  it('allows legitimate HTML documents while requiring session verification', () => {
    const html = enc('<!doctype html><html><head><title>Vekalet Pulu Makbuzu</title></head><body><table><tr><td>Makbuz</td></tr></table></body></html>');
    const res = validateDocumentBytes(html, { contentType: 'text/html; charset=utf-8' });
    expect(res.isValidDocument).toBe(true);
    expect(res.kind).toBe('html_document');
    expect(res.extension).toBe('html');
    expect(res.needsSessionVerification).toBe(true);
  });

  it('detects "not uploaded in UYAP" text responses', () => {
    const msg = enc('Evrak UYAP sistemine yüklenmemiş.');
    const res = validateDocumentBytes(msg, { contentType: 'text/plain; charset=utf-8' });
    expect(res.isValidDocument).toBe(false);
    expect(res.isNotUploaded).toBe(true);
    expect(res.status).toBe('not_uploaded_in_uyap');
  });
});
