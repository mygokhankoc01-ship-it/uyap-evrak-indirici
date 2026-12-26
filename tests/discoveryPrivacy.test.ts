import { describe, expect, it } from 'vitest';
import { sanitizeDiscoveryRequest, sanitizeDiscoveryUrl } from '../src/utils/discoveryPrivacy';
import type { ObservedNetworkRequest } from '../src/types/uyap';

describe('privacy-limited discovery', () => {
  it('retains static portal endpoint and safe query keys without private values', () => {
    const event: ObservedNetworkRequest = {
      id: '1234567890123-ab12cd', timestamp: '2026-12-26T12:00:00.000Z',
      transport: 'xhr', method: 'POST', status: 200,
      url: 'https://vatandas.uyap.gov.tr/main/list.ajx?dosyaId=private-case&token=private-token#private',
      requestBodyPreview: 'private-request', responsePreview: 'private-response',
      responseContentType: 'application/json; secret=private',
    };
    const result = sanitizeDiscoveryRequest(event);
    expect(result?.url).toBe('https://vatandas.uyap.gov.tr/main/list.ajx?dosyaId=&token=');
    expect(result?.requestBodyPreview).toBeUndefined();
    expect(result?.responsePreview).toBeUndefined();
    expect(result?.responseContentType).toBe('application/json');
    expect(JSON.stringify(result)).not.toContain('private');
    expect(sanitizeDiscoveryRequest(result!)?.url).toBe(result?.url);
  });

  it('rejects external and dynamic endpoints', () => {
    expect(sanitizeDiscoveryUrl('https://vatandas.uyap.gov.tr.evil.test/list.ajx')).toBeNull();
    expect(sanitizeDiscoveryUrl('https://vatandas.uyap.gov.tr/12345678901/list.ajx')).toBeNull();
    expect(sanitizeDiscoveryUrl('https://vatandas.uyap.gov.tr/document.pdf')).toBeNull();
    expect(sanitizeDiscoveryUrl('/main/list.ajx?dosyaId=1234')).toBe('https://vatandas.uyap.gov.tr/main/list.ajx?dosyaId=');
  });
});
