import {
  AlertTriangle,
  Archive,
  Pause,
  Play,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DownloadJobStatus,
  DownloadProgressSnapshot,
  LogEntry,
} from '../../types/download';
import type { CaseFile } from '../../types/uyap';

interface QueuedCaseItem {
  dosyaId: string;
  caseFile: CaseFile;
  count: number;
}

interface QueueAndProgressPanelProps {
  status: DownloadJobStatus;
  progress: DownloadProgressSnapshot | null;
  convertProgress: { current: number; total: number; fileName: string } | null;
  queueItems: QueuedCaseItem[];
  logs: LogEntry[];
  lastCompletedCase: CaseFile | null;
  lastCompletedCacheCount: number;
  onStartQueue: () => void;
  onPause: () => void;
  onResume: () => void;
  onCancel: () => void;
  onRemoveFromQueue: (dosyaId: string) => void;
  onClearLogs: () => void;
  onClearLastCaseCache: () => void;
  onRepackageLastCase: () => void;
}

const STATUS_LABELS: Record<DownloadJobStatus, { text: string; className: string }> = {
  idle: { text: 'Hazır', className: 'bg-slate-100 text-slate-700' },
  queued: { text: 'Kuyrukta', className: 'bg-blue-50 text-blue-700 ring-1 ring-blue-200' },
  running: { text: 'İndiriliyor', className: 'bg-blue-100 text-blue-800' },
  paused_user: { text: 'Duraklatıldı', className: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200' },
  paused_session: { text: 'Oturum Bekleniyor', className: 'bg-rose-100 text-rose-800 ring-1 ring-rose-300' },
  converting: { text: 'PDF Dönüştürülüyor', className: 'bg-indigo-100 text-indigo-800' },
  packaging: { text: 'ZIP Hazırlanıyor', className: 'bg-violet-100 text-violet-800' },
  completed: { text: 'Tamamlandı', className: 'bg-emerald-100 text-emerald-800' },
  cancelled: { text: 'İptal Edildi', className: 'bg-slate-200 text-slate-700' },
  error: { text: 'Hata', className: 'bg-rose-100 text-rose-800' },
};

function formatDuration(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return '—';
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return m > 0 ? `${m} dk ${s} sn` : `${s} sn`;
}

function logColor(level: LogEntry['level']): string {
  switch (level) {
    case 'success':
      return 'text-emerald-700';
    case 'warn':
      return 'text-amber-700';
    case 'error':
      return 'text-rose-700';
    default:
      return 'text-slate-600';
  }
}

export function QueueAndProgressPanel({
  status,
  progress,
  convertProgress,
  queueItems,
  logs,
  lastCompletedCase,
  lastCompletedCacheCount,
  onStartQueue,
  onPause,
  onResume,
  onCancel,
  onRemoveFromQueue,
  onClearLogs,
  onClearLastCaseCache,
  onRepackageLastCase,
}: QueueAndProgressPanelProps) {
  const badge = STATUS_LABELS[status] ?? STATUS_LABELS.idle;
  const isRunning = status === 'running';
  const isPaused = status === 'paused_user' || status === 'paused_session';
  const isBusy = isRunning || status === 'converting' || status === 'packaging';

  return (
    <div className="flex h-full flex-col gap-3">
      {/* Oturum düştü uyarısı */}
      {status === 'paused_session' && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 p-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <div className="min-w-0 flex-1">
              <h3 className="text-xs font-semibold text-rose-900">
                UYAP Oturumu Kapandı
              </h3>
              <p className="mt-1 text-[11px] text-rose-800">
                Bozuk HTML yanıtı kaydedilmedi. İndirilen tüm evraklar
                IndexedDB’de güvende. UYAP sekmesinde yeniden giriş yapıp
                aşağıdaki butona basın.
              </p>
              <button
                type="button"
                onClick={onResume}
                className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
              >
                <Play className="h-3.5 w-3.5" />
                Yeniden Giriş Yaptım — Devam Et
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Canlı ilerleme kartı */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-900">
            İşlem Durumu
          </span>
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${badge.className}`}>
            {badge.text}
          </span>
        </div>

        <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-blue-700 transition-all duration-200"
            style={{
              width: `${
                convertProgress && status === 'converting'
                  ? Math.round((convertProgress.current / Math.max(1, convertProgress.total)) * 100)
                  : (progress?.percent ?? 0)
              }%`,
            }}
          />
        </div>

        <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-600">
          <span className="truncate pr-2">
            {status === 'converting' && convertProgress
              ? `PDF çevriliyor (${convertProgress.current}/${convertProgress.total}): ${convertProgress.fileName}`
              : progress?.currentDocumentName
                ? progress.currentDocumentName
                : progress?.activeCase
                  ? `${progress.activeCase.mahkemeAdi} ${progress.activeCase.esasNo}`
                  : 'Aktif işlem yok'}
          </span>
          <span className="shrink-0 font-semibold text-slate-800">
            {progress ? `${progress.processed}/${progress.total} (${progress.percent}%)` : '0%'}
          </span>
        </div>

        {progress && (
          <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-center text-[10px]">
            <div className="rounded-md bg-slate-50 px-1.5 py-1">
              <div className="font-semibold text-slate-800">{progress.downloaded}</div>
              <div className="text-slate-500">İndirilen</div>
            </div>
            <div className="rounded-md bg-slate-50 px-1.5 py-1">
              <div className="font-semibold text-sky-700">{progress.fromCache}</div>
              <div className="text-slate-500">Önbellek</div>
            </div>
            <div className="rounded-md bg-slate-50 px-1.5 py-1">
              <div className="font-semibold text-emerald-700">{progress.skipped}</div>
              <div className="text-slate-500">Atlanan</div>
            </div>
            <div className="rounded-md bg-slate-50 px-1.5 py-1">
              <div className="font-semibold text-amber-700">{progress.notUploaded}</div>
              <div className="text-slate-500">UYAP’ta Yok</div>
            </div>
            <div className="rounded-md bg-slate-50 px-1.5 py-1">
              <div className="font-semibold text-rose-700">{progress.failed}</div>
              <div className="text-slate-500">Hata</div>
            </div>
            <div className="rounded-md bg-slate-50 px-1.5 py-1">
              <div className="font-semibold text-slate-800">
                {formatDuration(progress.estimatedRemainingMs)}
              </div>
              <div className="text-slate-500">Kalan Süre</div>
            </div>
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {!isBusy && !isPaused && queueItems.length > 0 && (
            <button
              type="button"
              onClick={onStartQueue}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <Play className="h-3.5 w-3.5" />
              Kuyruğu Başlat ({queueItems.length})
            </button>
          )}
          {isRunning && (
            <button
              type="button"
              onClick={onPause}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-600"
            >
              <Pause className="h-3.5 w-3.5" />
              Duraklat
            </button>
          )}
          {isPaused && status !== 'paused_session' && (
            <button
              type="button"
              onClick={onResume}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-blue-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
            >
              <Play className="h-3.5 w-3.5" />
              Devam Et
            </button>
          )}
          {(isBusy || isPaused) && (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
            >
              <Square className="h-3 w-3" />
              İptal
            </button>
          )}
        </div>
      </div>

      {/* Tamamlanan dosya önbellek yönetimi */}
      {lastCompletedCase && lastCompletedCacheCount > 0 && !isBusy && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-2.5">
          <p className="text-[11px] font-medium text-emerald-900">
            {lastCompletedCase.mahkemeAdi} {lastCompletedCase.esasNo} ({lastCompletedCacheCount} evrak önbellekte)
          </p>
          <div className="mt-2 flex items-center gap-1.5">
            <button
              type="button"
              onClick={onRepackageLastCase}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-md bg-white px-2 py-1 text-[11px] font-medium text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-50"
            >
              <Archive className="h-3 w-3" />
              Yeniden Paketle
            </button>
            <button
              type="button"
              onClick={onClearLastCaseCache}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-md bg-white px-2 py-1 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
            >
              <Trash2 className="h-3 w-3" />
              Önbelleği Temizle
            </button>
          </div>
        </div>
      )}

      {/* Kuyruk listesi */}
      {queueItems.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-xs">
          <h3 className="text-xs font-semibold text-slate-900">
            Bekleyen Dava Kuyruğu ({queueItems.length})
          </h3>
          <div className="mt-1.5 space-y-1">
            {queueItems.map((item) => (
              <div
                key={item.dosyaId}
                className="flex items-center justify-between gap-2 rounded-md bg-slate-50 px-2 py-1.5 text-[11px]"
              >
                <div className="min-w-0 flex-1 truncate text-slate-700">
                  <span className="font-medium">{item.caseFile.mahkemeAdi}</span>{' '}
                  {item.caseFile.esasNo} ({item.count} evrak)
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveFromQueue(item.dosyaId)}
                  className="text-slate-400 hover:text-rose-600"
                  title="Kuyruktan çıkar"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* İşlem günlüğü */}
      <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
          <h3 className="text-xs font-semibold text-slate-900">
            Canlı İşlem Günlüğü ({logs.length})
          </h3>
          <button
            type="button"
            onClick={onClearLogs}
            className="text-[11px] text-slate-500 hover:text-slate-800"
          >
            Temizle
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2 font-mono text-[10px] leading-relaxed">
          {logs.length === 0 ? (
            <p className="p-2 text-center font-sans text-xs text-slate-400">
              Henüz işlem kaydı yok.
            </p>
          ) : (
            logs
              .slice()
              .reverse()
              .map((entry) => (
                <div key={entry.id} className={`py-0.5 ${logColor(entry.level)}`}>
                  <span className="text-slate-400">
                    [{new Date(entry.timestamp).toLocaleTimeString('tr-TR')}]
                  </span>{' '}
                  {entry.message}
                </div>
              ))
          )}
        </div>
      </div>
    </div>
  );
}
