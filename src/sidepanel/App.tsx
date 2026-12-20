import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bug,
  Download,
  FolderTree,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import type {
  DownloadJobStatus,
  DownloadManifest,
  DownloadProgressSnapshot,
  LogEntry,
} from '../types/download';
import type { ActiveUyapTabInfo } from '../types/messages';
import type { CaseFile, DocumentNode } from '../types/uyap';
import { createDefaultCacheStore } from '../services/cacheDb';
import { DownloadEngine } from '../services/downloadEngine';
import {
  getDefaultSettings,
  loadSettings,
  resetSettings,
  saveSettings,
  type ExtensionSettings,
} from '../services/settingsStore';
import { UyapVatandasAdapter } from '../services/uyapAdapter';
import {
  packageCaseArchive,
  prepareCaseArchiveEntries,
} from '../services/zipPackager';
import { Logger } from '../utils/logger';
import { DebugDiscoveryPanel } from './components/DebugDiscoveryPanel';
import { DocumentTreePanel } from './components/DocumentTreePanel';
import { QueueAndProgressPanel } from './components/QueueAndProgressPanel';
import { SettingsPanel } from './components/SettingsPanel';

type TabKey = 'documents' | 'queue' | 'settings' | 'discovery';

interface QueuedCaseRecord {
  caseFile: CaseFile;
  selectedDocuments: DocumentNode[];
  skipEvrakIds: Set<string>;
}

const NAV_ITEMS: Array<{ key: TabKey; label: string; icon: typeof FolderTree }> = [
  { key: 'documents', label: 'Evraklar', icon: FolderTree },
  { key: 'queue', label: 'Kuyruk & İndirme', icon: Download },
  { key: 'settings', label: 'Ayarlar', icon: Settings },
  { key: 'discovery', label: 'Keşif / Debug', icon: Bug },
];

function collectLeafIds(node: DocumentNode): string[] {
  if (!node.isFolder) {
    return node.evrakId ? [node.evrakId] : [];
  }
  const ids: string[] = [];
  for (const child of node.children) {
    ids.push(...collectLeafIds(child));
  }
  return ids;
}

export function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('documents');
  const [tabInfo, setTabInfo] = useState<ActiveUyapTabInfo | null>(null);
  const [settings, setSettings] = useState<ExtensionSettings>(getDefaultSettings);

  // Dava & ağaç state'i
  const [activeCase, setActiveCase] = useState<CaseFile | null>(null);
  const [visibleCases, setVisibleCases] = useState<CaseFile[]>([]);
  const [tree, setTree] = useState<DocumentNode[]>([]);
  const [flatDocuments, setFlatDocuments] = useState<DocumentNode[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [cachedIds, setCachedIds] = useState<Set<string>>(new Set());
  const [loadedManifest, setLoadedManifest] = useState<DownloadManifest | null>(null);
  const [savedManifests, setSavedManifests] = useState<DownloadManifest[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState('');
  const [scanError, setScanError] = useState<string | null>(null);

  // Kuyruk, ilerleme & log state'i
  const [jobStatus, setJobStatus] = useState<DownloadJobStatus>('idle');
  const [progress, setProgress] = useState<DownloadProgressSnapshot | null>(null);
  const [convertProgress, setConvertProgress] = useState<{
    current: number;
    total: number;
    fileName: string;
  } | null>(null);
  const [queueRecords, setQueueRecords] = useState<QueuedCaseRecord[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [lastCompletedCase, setLastCompletedCase] = useState<CaseFile | null>(null);
  const [lastCompletedDocs, setLastCompletedDocs] = useState<DocumentNode[]>([]);
  const [lastCompletedCacheCount, setLastCompletedCacheCount] = useState(0);

  // Kalıcı servis örnekleri
  const adapterRef = useRef<UyapVatandasAdapter | null>(null);
  const cacheRef = useRef<ReturnType<typeof createDefaultCacheStore> | null>(null);
  const loggerRef = useRef<Logger | null>(null);
  const engineRef = useRef<DownloadEngine | null>(null);
  const activeRunRef = useRef<QueuedCaseRecord | null>(null);
  const directoryHandleRef = useRef<FileSystemDirectoryHandle | undefined>(undefined);
  const processingLoopRef = useRef(false);
  const queueRecordsRef = useRef<QueuedCaseRecord[]>([]);
  const settingsRef = useRef<ExtensionSettings>(settings);

  queueRecordsRef.current = queueRecords;
  settingsRef.current = settings;

  if (!adapterRef.current) adapterRef.current = new UyapVatandasAdapter();
  if (!cacheRef.current) cacheRef.current = createDefaultCacheStore();
  if (!loggerRef.current) loggerRef.current = new Logger();
  if (!engineRef.current) {
    engineRef.current = new DownloadEngine({
      adapter: adapterRef.current,
      cache: cacheRef.current,
      logger: loggerRef.current,
    });
  }

  const manifestIds = useMemo(
    () => new Set(loadedManifest?.downloadedEvrakIds ?? []),
    [loadedManifest]
  );

  const refreshManifestHistory = useCallback(async () => {
    const cache = cacheRef.current!;
    const list = (await cache.listManifests()).filter(
      (m) => m.mahkemeAdi || m.downloadedEvrakIds.length > 0
    );
    list.sort((a, b) => b.exportedAt.localeCompare(a.exportedAt));
    setSavedManifests(list);
  }, []);

  useEffect(() => {
    const logger = loggerRef.current!;
    const engine = engineRef.current!;

    const unsubLog = logger.subscribe((entry) => {
      setLogs((prev) => [...prev.slice(-299), entry]);
    });
    const unsubProgress = engine.onProgress((snap) => {
      setProgress(snap);
      setJobStatus(snap.status);
    });

    void loadSettings().then(setSettings);
    void refreshManifestHistory();

    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage({ type: 'GET_ACTIVE_UYAP_TAB' }, (response) => {
        if (chrome.runtime.lastError || !response?.ok || !response.tab) return;
        setTabInfo(response.tab as ActiveUyapTabInfo);
      });
    }

    return () => {
      unsubLog();
      unsubProgress();
    };
  }, [refreshManifestHistory]);

  const handleSettingsChange = (next: ExtensionSettings) => {
    setSettings(next);
    void saveSettings(next);
  };

  const handleSettingsReset = () => {
    void resetSettings().then(setSettings);
  };

  const refreshCachedIdsForCase = async (dosyaId: string) => {
    const records = await cacheRef.current!.getCaseDocuments(dosyaId);
    setCachedIds(new Set(records.map((r) => r.evrakId)));
  };

  const handleScanActivePage = async () => {
    setScanning(true);
    setScanError(null);
    setScanStatus('UYAP sayfası kontrol ediliyor…');
    try {
      const adapter = adapterRef.current!;
      const ctx = await adapter.getActiveCaseContext();
      setVisibleCases(ctx.cases);

      if (!ctx.dosyaId) {
        setActiveCase(null);
        setTree([]);
        setFlatDocuments([]);
        setSelectedIds(new Set());
        setScanStatus(
          ctx.cases.length > 0
            ? `Dosya Sorgulama ekranında ${ctx.cases.length} dava bulundu. Önce bir davanın Evrak sekmesini açın.`
            : 'Açık bir dava dosyası tespit edilemedi.'
        );
        return;
      }

      const result = await adapter.listDocuments(ctx.dosyaId, {
        dosyaIdRaw: ctx.dosyaIdRaw,
        onPageProgress: (page, total) => {
          setScanStatus(`Evrak ağacı taranıyor: Sayfa ${page}/${total}…`);
        },
      });

      const resolvedCase: CaseFile = {
        dosyaId: ctx.dosyaId,
        dosyaIdRaw: ctx.dosyaIdRaw,
        mahkemeAdi: ctx.birimAdi || result.caseName || 'UYAP Dosyası',
        esasNo: ctx.dosyaNo || ctx.dosyaId,
        dosyaTuru: '',
        yargiTuru:
          ctx.yargiTuru !== undefined && ctx.yargiTuru !== ''
            ? ctx.yargiTuru
            : result.yargiTuru || '1',
      };

      setActiveCase(resolvedCase);
      setTree(result.tree);
      setFlatDocuments(result.documents);

      // Önceki manifest varsa otomatik öner
      const rawManifest = await cacheRef.current!.getManifest(resolvedCase.dosyaId);
      const existingManifest =
        rawManifest && (rawManifest.mahkemeAdi || rawManifest.downloadedEvrakIds.length > 0)
          ? rawManifest
          : null;
      setLoadedManifest(existingManifest);
      const oldIds = new Set(existingManifest?.downloadedEvrakIds ?? []);

      // Varsayılan seçim: manifestte olmayan tüm yeni evraklar
      const defaultSelected = new Set(
        result.documents
          .filter((d) => !oldIds.has(d.evrakId))
          .map((d) => d.evrakId)
      );
      setSelectedIds(defaultSelected);

      await refreshCachedIdsForCase(resolvedCase.dosyaId);

      setScanStatus(
        existingManifest
          ? `${result.documents.length} evrak bulundu (${defaultSelected.size} yeni, ${oldIds.size} önceki manifestte mevcut).`
          : `${result.documents.length} evrak bulundu (${result.pageTotal} sayfa).`
      );
      loggerRef.current!.log(
        'info',
        `Evrak ağacı yüklendi: ${resolvedCase.mahkemeAdi} ${resolvedCase.esasNo} (${result.documents.length} evrak).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setScanError(msg);
      setScanStatus('');
      loggerRef.current!.log('error', `Tarama hatası: ${msg}`);
    } finally {
      setScanning(false);
    }
  };

  const handleToggleDocument = (evrakId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(evrakId)) next.delete(evrakId);
      else next.add(evrakId);
      return next;
    });
  };

  const handleToggleFolder = (folderNode: DocumentNode) => {
    const ids = collectLeafIds(folderNode);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const allSelected = ids.length > 0 && ids.every((id) => next.has(id));
      for (const id of ids) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  const handleSelectAll = () => {
    setSelectedIds(new Set(flatDocuments.map((d) => d.evrakId)));
  };

  const handleClearSelection = () => {
    setSelectedIds(new Set());
  };

  const handleSelectOnlyNew = () => {
    setSelectedIds(
      new Set(
        flatDocuments
          .filter((d) => !manifestIds.has(d.evrakId))
          .map((d) => d.evrakId)
      )
    );
  };

  const handleManifestLoaded = (manifest: DownloadManifest) => {
    setLoadedManifest(manifest);
    const oldSet = new Set(manifest.downloadedEvrakIds);
    setSelectedIds(
      new Set(
        flatDocuments
          .filter((d) => !oldSet.has(d.evrakId))
          .map((d) => d.evrakId)
      )
    );
    loggerRef.current!.log(
      'info',
      `Manifest uygulandı: ${manifest.downloadedEvrakIds.length} önceki evrak atlanacak.`
    );
  };

  const buildCurrentQueueRecord = (): QueuedCaseRecord | null => {
    if (!activeCase || selectedIds.size === 0) return null;
    const selectedDocs = flatDocuments.filter((d) => selectedIds.has(d.evrakId));
    return {
      caseFile: activeCase,
      selectedDocuments: selectedDocs,
      skipEvrakIds: new Set(
        loadedManifest && loadedManifest.dosyaId === activeCase.dosyaId
          ? loadedManifest.downloadedEvrakIds
          : []
      ),
    };
  };

  const finalizeAndPackageCase = async (record: QueuedCaseRecord) => {
    const engine = engineRef.current!;
    const cache = cacheRef.current!;
    const logger = loggerRef.current!;
    const currentSettings = settingsRef.current;

    const cachedRecords = await cache.getCaseDocuments(record.caseFile.dosyaId);
    const summary = engine.getSummary() ?? {
      total: record.selectedDocuments.length,
      downloaded: cachedRecords.length,
      converted: 0,
      skipped: 0,
      failed: 0,
      startedAt: new Date().toISOString(),
      entries: [],
    };

    if (cachedRecords.length === 0) {
      logger.log('warn', 'Paketlenecek indirilmiş evrak bulunamadı.');
      setJobStatus('completed');
      return;
    }

    setJobStatus('converting');
    setConvertProgress(null);

    const prepared = await prepareCaseArchiveEntries({
      caseFile: record.caseFile,
      documents: record.selectedDocuments,
      cachedRecords,
      summary,
      conversionOptions: currentSettings.conversion,
      onConvertProgress: (current, total, fileName) => {
        setConvertProgress({ current, total, fileName });
      },
    });

    setJobStatus('packaging');
    logger.log(
      'info',
      currentSettings.outputMode === 'filesystem'
        ? 'Dosyalar seçilen yerel klasöre yazılıyor…'
        : `ZIP arşivi oluşturuluyor: ${prepared.archiveFileName}`
    );

    await packageCaseArchive({
      outputMode: currentSettings.outputMode,
      archiveFileName: prepared.archiveFileName,
      entries: prepared.entries,
      manifest: prepared.manifest,
      summary: prepared.summary,
      directoryHandle: directoryHandleRef.current,
    });

    await cache.saveManifest(prepared.manifest);
    await refreshManifestHistory();
    await refreshCachedIdsForCase(record.caseFile.dosyaId);

    setLastCompletedCase(record.caseFile);
    setLastCompletedDocs(record.selectedDocuments);
    setLastCompletedCacheCount(cachedRecords.length);
    setConvertProgress(null);
    setJobStatus('completed');

    logger.log(
      'success',
      `Paketleme tamamlandı: ${prepared.archiveFileName} (${prepared.summary.converted} PDF üretildi, ${prepared.summary.failed} hata).`
    );
  };

  const ensureDirectoryHandleIfNeeded = async (): Promise<boolean> => {
    if (settingsRef.current.outputMode !== 'filesystem') {
      directoryHandleRef.current = undefined;
      return true;
    }
    if (directoryHandleRef.current) {
      return true;
    }
    if (!window.showDirectoryPicker) {
      loggerRef.current!.log('error', 'Bu tarayıcı File System Access API desteklemiyor.');
      return false;
    }
    try {
      directoryHandleRef.current = await window.showDirectoryPicker({
        mode: 'readwrite',
      });
      return true;
    } catch {
      loggerRef.current!.log('warn', 'Yerel klasör seçimi iptal edildi.');
      return false;
    }
  };

  const drainQueue = async () => {
    if (processingLoopRef.current) return;
    processingLoopRef.current = true;

    try {
      const hasDir = await ensureDirectoryHandleIfNeeded();
      if (!hasDir) return;

      while (queueRecordsRef.current.length > 0) {
        const next = queueRecordsRef.current[0];
        setQueueRecords((prev) => prev.slice(1));
        activeRunRef.current = next;

        await engineRef.current!.start({
          caseFile: next.caseFile,
          selectedDocuments: next.selectedDocuments,
          conversionOptions: settingsRef.current.conversion,
          rateLimit: settingsRef.current.rateLimit,
          skipEvrakIds: next.skipEvrakIds,
        });

        const afterStatus = engineRef.current!.getStatus();
        if (afterStatus === 'completed') {
          await finalizeAndPackageCase(next);
          activeRunRef.current = null;
          continue;
        }

        // Duraklatıldı, oturum düştü veya iptal edildi -> döngüden çık
        if (afterStatus === 'cancelled') {
          activeRunRef.current = null;
        }
        break;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setJobStatus('error');
      loggerRef.current!.log('error', `İşlem hatası: ${msg}`);
    } finally {
      processingLoopRef.current = false;
    }
  };

  const handleEnqueueCurrent = () => {
    const record = buildCurrentQueueRecord();
    if (!record) return;
    setQueueRecords((prev) => {
      const filtered = prev.filter((item) => item.caseFile.dosyaId !== record.caseFile.dosyaId);
      return [...filtered, record];
    });
    loggerRef.current!.log(
      'info',
      `Kuyruğa eklendi: ${record.caseFile.mahkemeAdi} ${record.caseFile.esasNo} (${record.selectedDocuments.length} evrak)`
    );
    setActiveTab('queue');
  };

  const handleStartNow = async () => {
    const record = buildCurrentQueueRecord();
    if (!record) return;
    setQueueRecords((prev) => [record, ...prev.filter((i) => i.caseFile.dosyaId !== record.caseFile.dosyaId)]);
    setActiveTab('queue');
    // React state ref güncellemesinin hemen görünmesi için senkron ref güncellemesi
    queueRecordsRef.current = [
      record,
      ...queueRecordsRef.current.filter((i) => i.caseFile.dosyaId !== record.caseFile.dosyaId),
    ];
    await drainQueue();
  };

  const handlePause = () => {
    engineRef.current!.pause();
    setJobStatus('paused_user');
  };

  const handleResume = async () => {
    const engine = engineRef.current!;
    await engine.resume();
    const afterStatus = engine.getStatus();
    if (afterStatus === 'completed' && activeRunRef.current) {
      try {
        await finalizeAndPackageCase(activeRunRef.current);
        activeRunRef.current = null;
        if (queueRecordsRef.current.length > 0) {
          await drainQueue();
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setJobStatus('error');
        loggerRef.current!.log('error', `Paketleme hatası: ${msg}`);
      }
    }
  };

  const handleCancel = () => {
    engineRef.current!.cancel();
    activeRunRef.current = null;
    setQueueRecords([]);
    setConvertProgress(null);
    setJobStatus('cancelled');
  };

  const handleRemoveFromQueue = (dosyaId: string) => {
    setQueueRecords((prev) => prev.filter((item) => item.caseFile.dosyaId !== dosyaId));
  };

  const handleClearLastCaseCache = async () => {
    if (!lastCompletedCase) return;
    await engineRef.current!.clearCaseCache(lastCompletedCase.dosyaId);
    setLastCompletedCacheCount(0);
    if (activeCase?.dosyaId === lastCompletedCase.dosyaId) {
      setCachedIds(new Set());
    }
  };

  const handleRepackageLastCase = async () => {
    if (!lastCompletedCase) return;
    try {
      const hasDir = await ensureDirectoryHandleIfNeeded();
      if (!hasDir) return;
      await finalizeAndPackageCase({
        caseFile: lastCompletedCase,
        selectedDocuments: lastCompletedDocs,
        skipEvrakIds: new Set(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setJobStatus('error');
      loggerRef.current!.log('error', `Yeniden paketleme hatası: ${msg}`);
    }
  };

  const handleDeleteManifest = async (dosyaId: string) => {
    if (typeof indexedDB !== 'undefined') {
      // Sadece listeden temizle ve yeniden yükle
      await cacheRef.current!.saveManifest({
        version: 1,
        dosyaId,
        mahkemeAdi: '',
        esasNo: '',
        exportedAt: new Date(0).toISOString(),
        downloadedEvrakIds: [],
        items: [],
      });
    }
    setSavedManifests((prev) => prev.filter((m) => m.dosyaId !== dosyaId));
    if (loadedManifest?.dosyaId === dosyaId) {
      setLoadedManifest(null);
    }
  };

  const isBusy =
    jobStatus === 'running' ||
    jobStatus === 'converting' ||
    jobStatus === 'packaging';

  return (
    <div className="flex h-full flex-col bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-sm font-semibold text-slate-900">
              UYAP Evrak İndirici
            </h1>
            <p className="text-[11px] text-slate-500">
              %100 Yerel · Çevrimdışı PDF · Sürüm 0.1.0
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ${
              tabInfo?.isUyap
                ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {tabInfo?.isUyap ? 'UYAP Aktif' : 'UYAP Bekleniyor'}
          </span>
        </div>
      </header>

      <nav className="grid grid-cols-4 border-b border-slate-200 bg-white text-[11px]">
        {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
          const selected = activeTab === key;
          const showBadge =
            key === 'queue' &&
            (queueRecords.length > 0 || isBusy || jobStatus === 'paused_session');
          return (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`relative flex flex-col items-center gap-1 border-b-2 px-1 py-2 font-medium transition-colors ${
                selected
                  ? 'border-blue-700 text-blue-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="truncate">{label}</span>
              {showBadge && (
                <span
                  className={`absolute right-2 top-1.5 h-2 w-2 rounded-full ${
                    jobStatus === 'paused_session' ? 'bg-rose-500' : 'bg-blue-600'
                  }`}
                />
              )}
            </button>
          );
        })}
      </nav>

      <main className="min-h-0 flex-1 overflow-y-auto p-3">
        {activeTab === 'documents' && (
          <DocumentTreePanel
            activeCase={activeCase}
            visibleCases={visibleCases}
            tree={tree}
            flatDocuments={flatDocuments}
            selectedIds={selectedIds}
            cachedIds={cachedIds}
            manifestIds={manifestIds}
            loadedManifest={loadedManifest}
            scanning={scanning}
            scanStatus={scanStatus}
            scanError={scanError}
            onScanActivePage={() => void handleScanActivePage()}
            onToggleDocument={handleToggleDocument}
            onToggleFolder={handleToggleFolder}
            onSelectAll={handleSelectAll}
            onClearSelection={handleClearSelection}
            onSelectOnlyNew={handleSelectOnlyNew}
            onManifestLoaded={handleManifestLoaded}
            onClearManifest={() => setLoadedManifest(null)}
            onEnqueue={handleEnqueueCurrent}
            onStartNow={() => void handleStartNow()}
            busy={isBusy}
          />
        )}

        {activeTab === 'queue' && (
          <QueueAndProgressPanel
            status={jobStatus}
            progress={progress}
            convertProgress={convertProgress}
            queueItems={queueRecords.map((r) => ({
              dosyaId: r.caseFile.dosyaId,
              caseFile: r.caseFile,
              count: r.selectedDocuments.length,
            }))}
            logs={logs}
            lastCompletedCase={lastCompletedCase}
            lastCompletedCacheCount={lastCompletedCacheCount}
            onStartQueue={() => void drainQueue()}
            onPause={handlePause}
            onResume={() => void handleResume()}
            onCancel={handleCancel}
            onRemoveFromQueue={handleRemoveFromQueue}
            onClearLogs={() => {
              loggerRef.current!.clear();
              setLogs([]);
            }}
            onClearLastCaseCache={() => void handleClearLastCaseCache()}
            onRepackageLastCase={() => void handleRepackageLastCase()}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsPanel
            settings={settings}
            savedManifests={savedManifests}
            onChange={handleSettingsChange}
            onReset={handleSettingsReset}
            onApplyManifest={(manifest) => {
              handleManifestLoaded(manifest);
              setActiveTab('documents');
            }}
            onDeleteManifest={(id) => void handleDeleteManifest(id)}
          />
        )}

        {activeTab === 'discovery' && <DebugDiscoveryPanel />}
      </main>

      <footer className="border-t border-slate-200 bg-white px-4 py-2 text-[10px] text-slate-500">
        Veriler yalnızca cihazınızda işlenir. Harici sunucuya istek yapılmaz.
      </footer>
    </div>
  );
}
