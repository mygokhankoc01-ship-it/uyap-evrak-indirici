export interface CaseFile {
  dosyaId: string;
  dosyaIdRaw?: string;
  mahkemeAdi: string;
  esasNo: string;
  dosyaTuru: string;
  yargiTuru: string;
  acilisTarihi?: string;
  durum?: string;
  rawMeta?: Record<string, unknown>;
}

export interface DocumentNode {
  id: string;
  evrakId: string;
  parentId?: string;
  parentEvrakId?: string;
  name: string;
  evrakTuru: string;
  tarih?: string;
  evrakNo?: string;
  gonderen?: string;
  tooltipInfo?: string;
  extension?: string;
  isFolder: boolean;
  isAttachment: boolean;
  folderPath: string[];
  children: DocumentNode[];
  rawMeta?: Record<string, unknown>;
}

export interface UyapPageContext {
  pageUrl: string;
  dosyaId?: string;
  dosyaIdRaw?: string;
  yargiTuru?: string;
  birimAdi?: string;
  dosyaNo?: string;
  hasDocumentTree: boolean;
  cases: CaseFile[];
}

export type EndpointKind =
  | 'listCases'
  | 'listDocuments'
  | 'documentMimeType'
  | 'downloadDocument'
  | 'sessionCheck'
  | 'unknown';

export interface EndpointTemplate {
  id: string;
  kind: EndpointKind;
  method: string;
  urlPattern: string;
  queryKeys: string[];
  bodyTemplate?: string;
  contentType?: string;
  capturedAt: string;
}

export interface ObservedNetworkRequest {
  id: string;
  timestamp: string;
  transport: 'fetch' | 'xhr';
  method: string;
  url: string;
  status: number;
  requestBodyPreview?: string;
  responseContentType?: string;
  responsePreview?: string;
}
