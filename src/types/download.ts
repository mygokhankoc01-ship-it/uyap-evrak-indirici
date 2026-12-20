import type { CaseFile } from './uyap';

export type ConversionMode =
  | 'original_only'
  | 'pdf_only'
  | 'original_and_pdf';

export type OutputMode = 'zip' | 'filesystem';

export interface RateLimitConfig {
  minDelayMs: number;
  maxDelayMs: number;
  batchSize: number;
  batchPauseMinMs: number;
  batchPauseMaxMs: number;
}

export const DEFAULT_RATE_LIMIT_CONFIG: RateLimitConfig = {
  minDelayMs: 1500,
  maxDelayMs: 2500,
  batchSize: 18,
  batchPauseMinMs: 5000,
  batchPauseMaxMs: 8000,
};

export interface ConversionOptions {
  mode: ConversionMode;
  addEsignNote: boolean;
  pdfSubfolder: boolean;
}

export const DEFAULT_CONVERSION_OPTIONS: ConversionOptions = {
  mode: 'original_and_pdf',
  addEsignNote: true,
  pdfSubfolder: true,
};

export type DownloadJobStatus =
  | 'idle'
  | 'queued'
  | 'running'
  | 'paused_user'
  | 'paused_session'
  | 'converting'
  | 'packaging'
  | 'completed'
  | 'cancelled'
  | 'error';

export interface ManifestItem {
  evrakId: string;
  relativePath: string;
  hash?: string;
  convertedToPdf: boolean;
}

export interface DownloadManifest {
  version: number;
  dosyaId: string;
  mahkemeAdi: string;
  esasNo: string;
  exportedAt: string;
  downloadedEvrakIds: string[];
  items: ManifestItem[];
}

export type DownloadReportStatus =
  | 'downloaded'
  | 'cached'
  | 'converted'
  | 'skipped'
  | 'not_uploaded'
  | 'failed';

export interface DownloadReportEntry {
  evrakId: string;
  name: string;
  relativePath?: string;
  status: DownloadReportStatus;
  reason?: string;
}

export interface DownloadSummary {
  total: number;
  downloaded: number;
  converted: number;
  skipped: number;
  failed: number;
  cached?: number;
  notUploaded?: number;
  startedAt: string;
  finishedAt?: string;
  entries: DownloadReportEntry[];
}

export interface DownloadProgressSnapshot {
  status: DownloadJobStatus;
  activeCase?: CaseFile;
  total: number;
  processed: number;
  downloaded: number;
  fromCache: number;
  skipped: number;
  failed: number;
  notUploaded: number;
  currentDocumentName?: string;
  elapsedMs: number;
  estimatedRemainingMs?: number;
  percent: number;
  queueLength: number;
}

export interface PersistedJobState {
  dosyaId: string;
  caseFile: CaseFile;
  status: DownloadJobStatus;
  selectedEvrakIds: string[];
  completedEvrakIds: string[];
  failedEntries: DownloadReportEntry[];
  notUploadedEntries: DownloadReportEntry[];
  skippedEntries: DownloadReportEntry[];
  updatedAt: string;
}

export type LogLevel = 'info' | 'warn' | 'error' | 'success';

export interface LogEntry {
  id: string;
  timestamp: string;
  level: LogLevel;
  message: string;
}
