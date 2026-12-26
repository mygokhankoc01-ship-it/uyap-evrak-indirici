import type { ObservedNetworkRequest } from '../types/uyap';

const UYAP_ORIGIN = 'https://vatandas.uyap.gov.tr';
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

// Limit diagnostics to static portal endpoint routes; never retain URL values,
// fragments, raw request bodies, or response content. Dynamic routes are omitted.
export function sanitizeDiscoveryUrl(raw: string, base = UYAP_ORIGIN): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw, base);
    if (url.origin !== UYAP_ORIGIN || url.username || url.password) return null;
    const segments = url.pathname.split('/').filter(Boolean);
    if (!segments.length || !/\.(ajx|uyap|jsp)$/i.test(segments.at(-1)!)) return null;
    if (segments.some((s) => !/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(s) || /\d{5,}/.test(s))) {
      return null;
    }
    const safe = new URL(url.origin + url.pathname);
    const keys = Array.from(new Set(url.searchParams.keys())).slice(0, 20);
    for (const key of keys) {
      if (/^[A-Za-z_][A-Za-z0-9_]{0,47}$/.test(key) && !/\d{5,}/.test(key)) {
        safe.searchParams.append(key, '');
      }
    }
    return safe.href;
  } catch {
    return null;
  }
}

export function sanitizeDiscoveryRequest(
  entry: ObservedNetworkRequest,
  base = UYAP_ORIGIN
): ObservedNetworkRequest | null {
  if (!entry || (entry.transport !== 'xhr' && entry.transport !== 'fetch')) return null;
  const url = sanitizeDiscoveryUrl(entry.url, base);
  const method = typeof entry.method === 'string' ? entry.method.toUpperCase() : '';
  if (!url || !METHODS.has(method)) return null;
  if (!Number.isInteger(entry.status) || entry.status < 0 || entry.status > 599) return null;
  const contentType = typeof entry.responseContentType === 'string'
    ? entry.responseContentType.split(';')[0].trim().toLowerCase()
    : '';
  return {
    id: /^\d{10,14}-[a-z0-9]{1,12}$/.test(entry.id)
      ? entry.id
      : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
    transport: entry.transport,
    method,
    url,
    status: entry.status,
    responseContentType: /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(contentType)
      ? contentType
      : undefined,
  };
}
