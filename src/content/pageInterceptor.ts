import type { ObservedNetworkRequest } from '../types/uyap';

interface UyapDosyaBilgileri {
  dosyaId?: string | number;
  birimAdi?: string;
  dosyaNo?: string;
  yargiTuru?: string | number;
}

declare global {
  interface Window {
    __UYAP_DISCOVERY_ENABLED__?: boolean;
    __UYAP_INTERCEPTOR_INSTALLED__?: boolean;
    dosya_bilgileri?: UyapDosyaBilgileri;
  }
}

const SOURCE_TO_PAGE = 'uyap-ext:to-page';
const SOURCE_FROM_PAGE = 'uyap-ext:from-page';
const PREVIEW_LIMIT = 800;

function truncate(text: string | undefined, limit = PREVIEW_LIMIT): string | undefined {
  if (!text) return undefined;
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function serializeBody(body: BodyInit | Document | null | undefined): string | undefined {
  if (!body) return undefined;
  if (typeof body === 'string') return truncate(body);
  if (body instanceof URLSearchParams) return truncate(body.toString());
  if (body instanceof FormData) {
    const keys: string[] = [];
    body.forEach((_val, key) => keys.push(key));
    return truncate(`[FormData: ${keys.join(', ')}]`);
  }
  return '[Binary/Stream Body]';
}

function emitObserved(entry: ObservedNetworkRequest): void {
  if (!window.__UYAP_DISCOVERY_ENABLED__) return;
  window.postMessage(
    {
      source: SOURCE_FROM_PAGE,
      type: 'DISCOVERY_EVENT',
      payload: entry,
    },
    window.location.origin
  );
}

function readPageGlobals(): {
  dosyaId?: string;
  birimAdi?: string;
  dosyaNo?: string;
  yargiTuru?: string;
} {
  const db = window.dosya_bilgileri;
  if (!db) return {};
  return {
    dosyaId: db.dosyaId !== undefined && db.dosyaId !== null ? String(db.dosyaId) : undefined,
    birimAdi: db.birimAdi ? String(db.birimAdi) : undefined,
    dosyaNo: db.dosyaNo ? String(db.dosyaNo) : undefined,
    // Ceza davasında yargiTuru = 0 geçerlidir; falsy kontrolü yapılmaz.
    yargiTuru:
      db.yargiTuru !== undefined && db.yargiTuru !== null && db.yargiTuru !== ''
        ? String(db.yargiTuru)
        : undefined,
  };
}

function installInterceptor(): void {
  if (window.__UYAP_INTERCEPTOR_INSTALLED__) return;
  window.__UYAP_INTERCEPTOR_INSTALLED__ = true;
  window.__UYAP_DISCOVERY_ENABLED__ = false;

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data as
      | { source?: string; type?: string; enabled?: boolean; requestId?: string }
      | undefined;
    if (data?.source !== SOURCE_TO_PAGE) return;

    if (data.type === 'SET_DISCOVERY_MODE') {
      window.__UYAP_DISCOVERY_ENABLED__ = Boolean(data.enabled);
      return;
    }

    if (data.type === 'GET_PAGE_GLOBALS' && data.requestId) {
      window.postMessage(
        {
          source: SOURCE_FROM_PAGE,
          type: 'PAGE_GLOBALS_RESULT',
          requestId: data.requestId,
          payload: readPageGlobals(),
        },
        window.location.origin
      );
    }
  });

  // Pasif fetch gözlemcisi (isteği veya yanıtı değiştirmez)
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const response = await originalFetch(input, init);
    if (window.__UYAP_DISCOVERY_ENABLED__) {
      try {
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
        const contentType = response.headers.get('content-type') ?? undefined;
        let responsePreview: string | undefined;
        if (contentType && (contentType.includes('json') || contentType.includes('text'))) {
          responsePreview = truncate(await response.clone().text());
        }
        emitObserved({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          timestamp: new Date().toISOString(),
          transport: 'fetch',
          method,
          url,
          status: response.status,
          requestBodyPreview: serializeBody(init?.body),
          responseContentType: contentType,
          responsePreview,
        });
      } catch {
        // Gözlem hatası portalın kendi isteğini etkilememelidir
      }
    }
    return response;
  };

  // Pasif XMLHttpRequest gözlemcisi
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  interface TrackedXhr extends XMLHttpRequest {
    __uyapMeta?: { method: string; url: string; bodyPreview?: string };
  }

  XMLHttpRequest.prototype.open = function (
    this: TrackedXhr,
    method: string,
    url: string | URL,
    async?: boolean,
    username?: string | null,
    password?: string | null
  ) {
    this.__uyapMeta = {
      method: method.toUpperCase(),
      url: typeof url === 'string' ? url : url.href,
    };
    return originalOpen.call(
      this,
      method,
      url,
      async ?? true,
      username ?? null,
      password ?? null
    );
  };

  XMLHttpRequest.prototype.send = function (
    this: TrackedXhr,
    body?: Document | XMLHttpRequestBodyInit | null
  ) {
    if (this.__uyapMeta && window.__UYAP_DISCOVERY_ENABLED__) {
      this.__uyapMeta.bodyPreview = serializeBody(body);
      this.addEventListener(
        'loadend',
        () => {
          try {
            const contentType = this.getResponseHeader('content-type') ?? undefined;
            let responsePreview: string | undefined;
            if (
              (!this.responseType || this.responseType === 'text') &&
              contentType &&
              (contentType.includes('json') || contentType.includes('text'))
            ) {
              responsePreview = truncate(this.responseText);
            }
            emitObserved({
              id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              timestamp: new Date().toISOString(),
              transport: 'xhr',
              method: this.__uyapMeta?.method ?? 'GET',
              url: this.__uyapMeta?.url ?? '',
              status: this.status,
              requestBodyPreview: this.__uyapMeta?.bodyPreview,
              responseContentType: contentType,
              responsePreview,
            });
          } catch {
            // Gözlem hatası portalın kendi isteğini etkilememelidir
          }
        },
        { once: true }
      );
    }
    return originalSend.call(this, body ?? null);
  };
}

installInterceptor();
