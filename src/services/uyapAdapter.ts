import type {
  CaseFile,
  DocumentNode,
  EndpointTemplate,
  UyapPageContext,
} from '../types/uyap';
import type { ExtensionMessage, PageFetchResult } from '../types/messages';
import {
  mergeAndDeduplicatePages,
  parseDocumentTreeHtml,
  parseDosyaMetaFromHtml,
  type ParsedTreePage,
} from './uyapTreeParser';

export const UYAP_ORIGIN = 'https://vatandas.uyap.gov.tr';
export const DEFAULT_ENDPOINTS = {
  listDocuments: `${UYAP_ORIGIN}/main/jsp/vatandas/dosya_evrak_bilgileri_brd.ajx`,
  documentMimeType: `${UYAP_ORIGIN}/main/jsp/vatandas/dosya_evrak_turu_brd.ajx`,
  downloadDocument: `${UYAP_ORIGIN}/main/jsp/download_document_brd.uyap`,
  sessionCheck: `${UYAP_ORIGIN}/main/jsp/vatandas/index.jsp`,
} as const;

export interface DownloadedDocumentPayload {
  bytes: Uint8Array;
  status: number;
  finalUrl: string;
  contentType?: string;
  contentDisposition?: string;
  suggestedFileName?: string;
  mimeHint?: string;
}

export interface ListDocumentsOptions {
  dosyaIdRaw?: string;
  onPageProgress?: (page: number, totalPages: number) => void;
}

export interface ListDocumentsResult {
  caseName: string;
  pageTotal: number;
  yargiTuru?: string;
  tree: DocumentNode[];
  documents: DocumentNode[];
}

export interface UyapAdapter {
  setEndpointTemplate(template: EndpointTemplate): void;
  getEndpointTemplates(): EndpointTemplate[];
  getActiveCaseContext(): Promise<UyapPageContext>;
  listCases(): Promise<CaseFile[]>;
  listDocuments(
    dosyaId: string,
    options?: ListDocumentsOptions
  ): Promise<ListDocumentsResult>;
  getDocumentMimeType(evrakId: string): Promise<string>;
  downloadDocument(
    dosyaId: string,
    evrakId: string,
    yargiTuru?: string,
    mimeHint?: string
  ): Promise<DownloadedDocumentPayload>;
  checkSessionActive(): Promise<boolean>;
}

export interface HttpTextResult {
  ok: boolean;
  status: number;
  finalUrl: string;
  text: string;
  contentType?: string;
}

export interface HttpBinaryResult {
  ok: boolean;
  status: number;
  finalUrl: string;
  bytes: Uint8Array;
  contentType?: string;
  contentDisposition?: string;
}

export interface UyapHttpTransport {
  getPageContext(): Promise<UyapPageContext>;
  fetchText(
    url: string,
    init?: {
      method?: 'GET' | 'POST';
      headers?: Record<string, string>;
      body?: string;
    }
  ): Promise<HttpTextResult>;
  fetchBinary(url: string): Promise<HttpBinaryResult>;
}

async function getActiveUyapTabId(): Promise<number> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const active = tabs[0];
  if (!active?.id || !active.url?.startsWith(UYAP_ORIGIN)) {
    throw new Error('Aktif bir UYAP Vatandaş Portal sekmesi bulunamadı.');
  }
  return active.id;
}

/**
 * Chrome MV3 eklenti bağlamında gerçek UYAP ağ çağrılarını yürütür.
 * - Text/AJX istekleri content script üzerinden same-origin yapılır (çerez + Referer garantisi).
 * - İkili belge indirmeleri doğrudan arrayBuffer olarak çekilir (base64 bellek şişmesi olmaz).
 */
export class ExtensionUyapTransport implements UyapHttpTransport {
  async getPageContext(): Promise<UyapPageContext> {
    const tabId = await getActiveUyapTabId();
    const message: ExtensionMessage = { type: 'GET_UYAP_PAGE_CONTEXT' };
    const response = (await chrome.tabs.sendMessage(tabId, message)) as
      | { ok: true; context: UyapPageContext }
      | { ok: false; error: string }
      | undefined;

    if (!response?.ok) {
      throw new Error(
        response?.error || 'UYAP sayfa bağlamı okunamadı. Sayfayı yenileyip tekrar deneyin.'
      );
    }
    return response.context;
  }

  async fetchText(
    url: string,
    init?: {
      method?: 'GET' | 'POST';
      headers?: Record<string, string>;
      body?: string;
    }
  ): Promise<HttpTextResult> {
    const tabId = await getActiveUyapTabId();
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const message: ExtensionMessage = {
      type: 'PAGE_FETCH_REQUEST',
      payload: {
        requestId,
        url,
        method: init?.method ?? 'GET',
        headers: init?.headers,
        body: init?.body,
        responseType: 'text',
      },
    };

    const response = (await chrome.tabs.sendMessage(tabId, message)) as
      | { ok: true; result: PageFetchResult }
      | { ok: false; error: string }
      | undefined;

    if (!response?.ok) {
      throw new Error(response?.error || 'Sayfa üzerinden ağ isteği gönderilemedi.');
    }

    const res = response.result;
    if (res.error) {
      throw new Error(res.error);
    }

    return {
      ok: res.ok,
      status: res.status,
      finalUrl: res.finalUrl || url,
      text: res.textData ?? '',
      contentType: res.contentType,
    };
  }

  async fetchBinary(url: string): Promise<HttpBinaryResult> {
    const response = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });

    const buffer = await response.arrayBuffer();
    return {
      ok: response.ok,
      status: response.status,
      finalUrl: response.url || url,
      bytes: new Uint8Array(buffer),
      contentType: response.headers.get('content-type') ?? undefined,
      contentDisposition: response.headers.get('content-disposition') ?? undefined,
    };
  }
}

export class UyapSessionExpiredError extends Error {
  constructor(message = 'UYAP oturumu düştü. Lütfen yeniden giriş yapın.') {
    super(message);
    this.name = 'UyapSessionExpiredError';
  }
}

function extractFileNameFromDisposition(cd?: string): string | undefined {
  if (!cd) return undefined;
  const utf8Match = cd.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  const plainMatch = cd.match(/filename\s*=\s*"?([^";]+)"?/i);
  const raw = utf8Match?.[1] ?? plainMatch?.[1];
  if (!raw) return undefined;
  try {
    return decodeURIComponent(raw.trim());
  } catch {
    return raw.trim();
  }
}

export class UyapVatandasAdapter implements UyapAdapter {
  private readonly templates = new Map<EndpointTemplate['kind'], EndpointTemplate>();
  private lastPageUrl = `${UYAP_ORIGIN}/main/jsp/vatandas/index.jsp`;

  constructor(
    private readonly transport: UyapHttpTransport = new ExtensionUyapTransport()
  ) {}

  setEndpointTemplate(template: EndpointTemplate): void {
    this.templates.set(template.kind, template);
  }

  getEndpointTemplates(): EndpointTemplate[] {
    return Array.from(this.templates.values());
  }

  private resolveUrl(
    kind: EndpointTemplate['kind'],
    relativeName: string,
    defaultFallback: string,
    baseUrl?: string
  ): string {
    const tpl = this.templates.get(kind);
    if (tpl?.urlPattern) {
      return tpl.urlPattern;
    }
    if (baseUrl && baseUrl.startsWith(UYAP_ORIGIN)) {
      try {
        return new URL(relativeName, baseUrl).toString();
      } catch {
        return defaultFallback;
      }
    }
    return defaultFallback;
  }

  async getActiveCaseContext(): Promise<UyapPageContext> {
    const ctx = await this.transport.getPageContext();
    if (ctx.pageUrl) {
      this.lastPageUrl = ctx.pageUrl;
    }
    return ctx;
  }

  async listCases(): Promise<CaseFile[]> {
    const ctx = await this.getActiveCaseContext();
    return ctx.cases;
  }

  async listDocuments(
    dosyaId: string,
    options?: ListDocumentsOptions
  ): Promise<ListDocumentsResult> {
    const baseUrl = this.lastPageUrl;
    const listUrl = this.resolveUrl(
      'listDocuments',
      'dosya_evrak_bilgileri_brd.ajx',
      DEFAULT_ENDPOINTS.listDocuments,
      baseUrl
    );
    const idToSend = options?.dosyaIdRaw || dosyaId;

    const fetchTreePage = async (pageNumber: number): Promise<{ html: string; parsed: ParsedTreePage }> => {
      const body = new URLSearchParams({
        dosyaId: idToSend,
        pageNumber: String(pageNumber),
      }).toString();

      const res = await this.transport.fetchText(listUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body,
      });

      if (!res.ok) {
        throw new Error(`Evrak listesi alınamadı (HTTP ${res.status}).`);
      }
      if (/nosession/i.test(res.text) || /oturumunuz sonlan/i.test(res.text)) {
        throw new UyapSessionExpiredError();
      }
      if (/<error[\s>]/i.test(res.text)) {
        throw new Error('UYAP evrak listesi sorgusunda hata döndürdü.');
      }

      return {
        html: res.text,
        parsed: parseDocumentTreeHtml(res.text),
      };
    };

    const first = await fetchTreePage(1);
    const pageTotal = first.parsed.pageTotal;
    const meta = parseDosyaMetaFromHtml(first.html);
    options?.onPageProgress?.(1, pageTotal);

    const pages: ParsedTreePage[] = [first.parsed];
    for (let page = 2; page <= pageTotal; page++) {
      const next = await fetchTreePage(page);
      pages.push(next.parsed);
      options?.onPageProgress?.(page, pageTotal);
    }

    const merged = mergeAndDeduplicatePages(pages);
    return {
      caseName: merged.caseName,
      pageTotal,
      yargiTuru: meta.yargiTuru,
      tree: merged.tree,
      documents: merged.documents,
    };
  }

  async getDocumentMimeType(evrakId: string): Promise<string> {
    const mimeUrl = this.resolveUrl(
      'documentMimeType',
      'dosya_evrak_turu_brd.ajx',
      DEFAULT_ENDPOINTS.documentMimeType,
      this.lastPageUrl
    );

    const body = new URLSearchParams({
      evrakId: `"${evrakId}"`,
    }).toString();

    const res = await this.transport.fetchText(mimeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body,
    });

    if (/nosession/i.test(res.text)) {
      throw new UyapSessionExpiredError();
    }

    const match = res.text.match(/<MimeTypes>([^<]*)<\/MimeTypes>/i);
    return match ? match[1].trim() : '';
  }

  async downloadDocument(
    dosyaId: string,
    evrakId: string,
    yargiTuru = '1',
    mimeHint?: string
  ): Promise<DownloadedDocumentPayload> {
    // Ceza davalarında yargiTuru === "0" geçerlidir; falsy || "1" ile ezilmemelidir.
    const safeYargiTuru =
      yargiTuru !== undefined && yargiTuru !== null && yargiTuru !== ''
        ? String(yargiTuru)
        : '1';

    const query = new URLSearchParams({
      evrakId,
      dosyaId,
      yargiTuru: safeYargiTuru,
    }).toString();

    const primaryBase = this.resolveUrl(
      'downloadDocument',
      'download_document_brd.uyap',
      DEFAULT_ENDPOINTS.downloadDocument,
      this.lastPageUrl
    );
    const primaryUrl = `${primaryBase}?${query}`;

    let res = await this.transport.fetchBinary(primaryUrl);

    // Göreli URL 404 verirse bilinen mutlak Vatandaş Portal yolunu dene
    if (res.status === 404 && primaryBase !== DEFAULT_ENDPOINTS.downloadDocument) {
      const fallbackUrl = `${DEFAULT_ENDPOINTS.downloadDocument}?${query}`;
      res = await this.transport.fetchBinary(fallbackUrl);
    }

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    return {
      bytes: res.bytes,
      status: res.status,
      finalUrl: res.finalUrl,
      contentType: res.contentType,
      contentDisposition: res.contentDisposition,
      suggestedFileName: extractFileNameFromDisposition(res.contentDisposition),
      mimeHint,
    };
  }

  async checkSessionActive(): Promise<boolean> {
    const checkUrl = this.resolveUrl(
      'sessionCheck',
      'index.jsp',
      DEFAULT_ENDPOINTS.sessionCheck
    );
    try {
      const res = await this.transport.fetchText(checkUrl, { method: 'GET' });
      return res.ok && /\/main\/jsp\/vatandas\//i.test(res.finalUrl);
    } catch {
      // Geçici ağ hatası oturumun kesinlikle düştüğü anlamına gelmez
      return true;
    }
  }
}

/**
 * Önceki iskelet referansları için takma ad.
 */
export const ConfigurableUyapAdapter = UyapVatandasAdapter;
