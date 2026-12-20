import type {
  ObservedNetworkRequest,
  UyapPageContext,
} from './uyap';

export type ConvertTargetFormat = 'udf' | 'tiff';

export interface ConvertToPdfPayload {
  requestId: string;
  sourceFormat: ConvertTargetFormat;
  fileName: string;
  bytesBase64: string;
  addEsignNote: boolean;
}

export interface ConvertToPdfResult {
  requestId: string;
  ok: boolean;
  pdfBase64?: string;
  hasEsign?: boolean;
  pageCount?: number;
  error?: string;
}

export interface PageFetchPayload {
  requestId: string;
  url: string;
  method: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  responseType: 'text' | 'json' | 'arrayBuffer';
}

export interface PageFetchResult {
  requestId: string;
  ok: boolean;
  status: number;
  finalUrl?: string;
  contentType?: string;
  contentDisposition?: string;
  textData?: string;
  jsonData?: unknown;
  buffer?: ArrayBuffer;
  error?: string;
}

export interface ActiveUyapTabInfo {
  isUyap: boolean;
  tabId?: number;
  url?: string;
  title?: string;
}

export type ExtensionMessage =
  | { type: 'PING' }
  | { type: 'OPEN_SIDEPANEL' }
  | { type: 'GET_ACTIVE_UYAP_TAB' }
  | { type: 'GET_UYAP_PAGE_CONTEXT' }
  | { type: 'SET_DISCOVERY_MODE'; enabled: boolean }
  | { type: 'DISCOVERY_EVENT'; payload: ObservedNetworkRequest }
  | { type: 'GET_DISCOVERY_EVENTS' }
  | { type: 'CLEAR_DISCOVERY_EVENTS' }
  | { type: 'PAGE_FETCH_REQUEST'; payload: PageFetchPayload }
  | { type: 'CONVERT_TO_PDF_REQUEST'; payload: ConvertToPdfPayload }
  | { type: 'OFFSCREEN_CONVERT_TO_PDF'; payload: ConvertToPdfPayload };

export type ExtensionResponse =
  | { ok: true; message?: string }
  | { ok: true; tab: ActiveUyapTabInfo }
  | { ok: true; context: UyapPageContext }
  | { ok: true; events: ObservedNetworkRequest[] }
  | { ok: true; result: PageFetchResult }
  | { ok: true; result: ConvertToPdfResult }
  | { ok: false; error: string };
