import type {
  EndpointKind,
  EndpointTemplate,
  ObservedNetworkRequest,
} from '../types/uyap';

const STORAGE_EVENTS_KEY = 'uyap_discovery_events_v1';
const STORAGE_TEMPLATES_KEY = 'uyap_endpoint_templates_v1';
const MAX_EVENTS = 200;

function hasChromeStorage(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
}

export function classifyEndpointKind(url: string): EndpointKind {
  const lower = url.toLowerCase();
  if (lower.includes('dosya_evrak_bilgileri_brd.ajx')) return 'listDocuments';
  if (lower.includes('dosya_evrak_turu_brd.ajx')) return 'documentMimeType';
  if (lower.includes('download_document_brd.uyap')) return 'downloadDocument';
  if (lower.includes('/main/jsp/vatandas/index.jsp')) return 'sessionCheck';
  if (lower.includes('dosya_sorgula') || lower.includes('dosya_list')) return 'listCases';
  return 'unknown';
}

function buildTemplateFromRequest(req: ObservedNetworkRequest): EndpointTemplate | null {
  const kind = classifyEndpointKind(req.url);
  if (kind === 'unknown') return null;

  let urlPattern = req.url;
  let queryKeys: string[] = [];
  try {
    const parsed = new URL(req.url, 'https://vatandas.uyap.gov.tr');
    urlPattern = `${parsed.origin}${parsed.pathname}`;
    queryKeys = Array.from(parsed.searchParams.keys());
  } catch {
    // Göreli veya alışılmadık URL varsa ham halini koru
  }

  return {
    id: `${kind}:${req.method}:${urlPattern}`,
    kind,
    method: req.method,
    urlPattern,
    queryKeys,
    bodyTemplate: req.requestBodyPreview,
    contentType: req.responseContentType,
    capturedAt: req.timestamp,
  };
}

export class DiscoveryStore {
  private requests: ObservedNetworkRequest[] = [];
  private templates = new Map<EndpointKind, EndpointTemplate>();
  private hydrated = false;

  async hydrate(): Promise<void> {
    if (this.hydrated || !hasChromeStorage()) {
      this.hydrated = true;
      return;
    }

    const stored = await chrome.storage.local.get([
      STORAGE_EVENTS_KEY,
      STORAGE_TEMPLATES_KEY,
    ]);

    if (Array.isArray(stored[STORAGE_EVENTS_KEY])) {
      this.requests = stored[STORAGE_EVENTS_KEY].slice(-MAX_EVENTS);
    }

    if (Array.isArray(stored[STORAGE_TEMPLATES_KEY])) {
      for (const tpl of stored[STORAGE_TEMPLATES_KEY] as EndpointTemplate[]) {
        if (tpl?.kind) {
          this.templates.set(tpl.kind, tpl);
        }
      }
    }

    this.hydrated = true;
  }

  async record(request: ObservedNetworkRequest): Promise<void> {
    await this.hydrate();
    this.requests.push(request);
    if (this.requests.length > MAX_EVENTS) {
      this.requests = this.requests.slice(-MAX_EVENTS);
    }

    const extracted = buildTemplateFromRequest(request);
    if (extracted) {
      this.templates.set(extracted.kind, extracted);
    }

    await this.persist();
  }

  async getRequests(): Promise<readonly ObservedNetworkRequest[]> {
    await this.hydrate();
    return [...this.requests];
  }

  async extractTemplates(): Promise<EndpointTemplate[]> {
    await this.hydrate();
    return Array.from(this.templates.values());
  }

  async saveTemplate(template: EndpointTemplate): Promise<void> {
    await this.hydrate();
    this.templates.set(template.kind, template);
    await this.persist();
  }

  async clear(): Promise<void> {
    this.requests = [];
    this.templates.clear();
    if (hasChromeStorage()) {
      await chrome.storage.local.remove([
        STORAGE_EVENTS_KEY,
        STORAGE_TEMPLATES_KEY,
      ]);
    }
  }

  private async persist(): Promise<void> {
    if (!hasChromeStorage()) return;
    await chrome.storage.local.set({
      [STORAGE_EVENTS_KEY]: this.requests,
      [STORAGE_TEMPLATES_KEY]: Array.from(this.templates.values()),
    });
  }
}
