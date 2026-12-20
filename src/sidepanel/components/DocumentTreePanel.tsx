import { useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  Folder,
  FolderOpen,
  ListPlus,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Upload,
} from 'lucide-react';
import type { DownloadManifest } from '../../types/download';
import type { CaseFile, DocumentNode } from '../../types/uyap';
import { parseManifestFromFile } from '../../services/zipPackager';

interface DocumentTreePanelProps {
  activeCase: CaseFile | null;
  visibleCases: CaseFile[];
  tree: DocumentNode[];
  flatDocuments: DocumentNode[];
  selectedIds: Set<string>;
  cachedIds: Set<string>;
  manifestIds: Set<string>;
  loadedManifest: DownloadManifest | null;
  scanning: boolean;
  scanStatus: string;
  scanError: string | null;
  onScanActivePage: () => void;
  onToggleDocument: (evrakId: string) => void;
  onToggleFolder: (folderNode: DocumentNode) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onSelectOnlyNew: () => void;
  onManifestLoaded: (manifest: DownloadManifest) => void;
  onClearManifest: () => void;
  onEnqueue: () => void;
  onStartNow: () => void;
  busy: boolean;
}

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

function filterTree(nodes: DocumentNode[], query: string): DocumentNode[] {
  if (!query) return nodes;
  const q = query.toLocaleLowerCase('tr-TR');
  const out: DocumentNode[] = [];
  for (const node of nodes) {
    if (!node.isFolder) {
      const hay = `${node.name} ${node.evrakTuru} ${node.evrakNo ?? ''} ${node.gonderen ?? ''} ${node.tarih ?? ''}`.toLocaleLowerCase('tr-TR');
      if (hay.includes(q)) {
        out.push(node);
      }
      continue;
    }
    const filteredChildren = filterTree(node.children, q);
    if (
      filteredChildren.length > 0 ||
      node.name.toLocaleLowerCase('tr-TR').includes(q)
    ) {
      out.push({ ...node, children: filteredChildren });
    }
  }
  return out;
}

export function DocumentTreePanel({
  activeCase,
  visibleCases,
  tree,
  flatDocuments,
  selectedIds,
  cachedIds,
  manifestIds,
  loadedManifest,
  scanning,
  scanStatus,
  scanError,
  onScanActivePage,
  onToggleDocument,
  onToggleFolder,
  onSelectAll,
  onClearSelection,
  onSelectOnlyNew,
  onManifestLoaded,
  onClearManifest,
  onEnqueue,
  onStartNow,
  busy,
}: DocumentTreePanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set());
  const [manifestError, setManifestError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filteredTree = useMemo(
    () => filterTree(tree, searchQuery.trim()),
    [tree, searchQuery]
  );

  const newCount = useMemo(
    () => flatDocuments.filter((d) => !manifestIds.has(d.evrakId)).length,
    [flatDocuments, manifestIds]
  );

  const toggleCollapse = (folderId: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  };

  const handleManifestFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setManifestError(null);
    try {
      const parsed = await parseManifestFromFile(file);
      onManifestLoaded(parsed);
    } catch (err) {
      setManifestError(err instanceof Error ? err.message : String(err));
    }
  };

  const renderNode = (node: DocumentNode, depth: number) => {
    if (node.isFolder) {
      const leafIds = collectLeafIds(node);
      const selectedCount = leafIds.filter((id) => selectedIds.has(id)).length;
      const allSelected = leafIds.length > 0 && selectedCount === leafIds.length;
      const partialSelected = selectedCount > 0 && selectedCount < leafIds.length;
      const isCollapsed = collapsedFolders.has(node.id);

      return (
        <div key={node.id}>
          <div
            className="flex items-center gap-1.5 rounded-md px-1.5 py-1 hover:bg-slate-100"
            style={{ paddingLeft: `${depth * 12 + 4}px` }}
          >
            <button
              type="button"
              onClick={() => toggleCollapse(node.id)}
              className="text-slate-400 hover:text-slate-700"
              aria-label={isCollapsed ? 'Klasörü aç' : 'Klasörü kapat'}
            >
              {isCollapsed ? (
                <ChevronRight className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onToggleFolder(node)}
              className="flex items-center gap-1.5 text-left text-xs font-medium text-slate-800 flex-1 min-w-0"
            >
              {allSelected ? (
                <CheckSquare className="h-3.5 w-3.5 shrink-0 text-blue-700" />
              ) : partialSelected ? (
                <CheckSquare className="h-3.5 w-3.5 shrink-0 text-blue-400" />
              ) : (
                <Square className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              )}
              {isCollapsed ? (
                <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
              ) : (
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-500" />
              )}
              <span className="truncate">{node.name}</span>
              <span className="ml-auto shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-normal text-slate-500">
                {selectedCount}/{leafIds.length}
              </span>
            </button>
          </div>
          {!isCollapsed && (
            <div>{node.children.map((child) => renderNode(child, depth + 1))}</div>
          )}
        </div>
      );
    }

    const isSelected = selectedIds.has(node.evrakId);
    const inManifest = manifestIds.has(node.evrakId);
    const inCache = cachedIds.has(node.evrakId);

    return (
      <label
        key={node.id}
        className={`flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-xs transition-colors ${
          isSelected ? 'bg-blue-50/70 hover:bg-blue-50' : 'hover:bg-slate-50'
        }`}
        style={{ paddingLeft: `${depth * 12 + 22}px` }}
      >
        <input
          type="checkbox"
          checked={isSelected}
          onChange={() => onToggleDocument(node.evrakId)}
          className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
        />
        <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium text-slate-800">{node.name}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-slate-500">
            {node.tarih && <span>{node.tarih}</span>}
            {node.evrakNo && <span>· No: {node.evrakNo}</span>}
            {node.isAttachment && (
              <span className="rounded bg-purple-50 px-1 py-0.5 font-medium text-purple-700 ring-1 ring-purple-200">
                Ek
              </span>
            )}
            {inManifest && (
              <span className="rounded bg-emerald-50 px-1 py-0.5 font-medium text-emerald-700 ring-1 ring-emerald-200">
                Manifestte Var
              </span>
            )}
            {inCache && (
              <span className="rounded bg-sky-50 px-1 py-0.5 font-medium text-sky-700 ring-1 ring-sky-200">
                Önbellekte
              </span>
            )}
          </div>
        </div>
      </label>
    );
  };

  return (
    <div className="flex h-full flex-col gap-3">
      {/* Aktif dava kartı */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-xs font-semibold text-slate-900">
              {activeCase
                ? `${activeCase.mahkemeAdi}`
                : 'Dava Dosyası Seçilmedi'}
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {activeCase
                ? `Esas: ${activeCase.esasNo} · ${flatDocuments.length} evrak`
                : 'UYAP Vatandaş Portal’da bir dava dosyasının Evrak sekmesini açıp tarayın.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onScanActivePage}
            disabled={scanning}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-blue-700 px-2.5 py-1.5 text-xs font-medium text-white shadow-xs transition hover:bg-blue-800 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Taranıyor…' : 'Evrakları Getir'}
          </button>
        </div>

        {scanStatus && (
          <p className="mt-2 rounded-md bg-slate-50 px-2 py-1 text-[11px] text-slate-600">
            {scanStatus}
          </p>
        )}
        {scanError && (
          <p className="mt-2 rounded-md bg-rose-50 px-2 py-1 text-[11px] text-rose-700 ring-1 ring-rose-200">
            {scanError}
          </p>
        )}
      </div>

      {/* Dosya Sorgulama listesi bilgi kartı */}
      {!activeCase && visibleCases.length > 0 && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3">
          <p className="text-xs font-medium text-blue-900">
            Ekranda {visibleCases.length} dava dosyası tespit edildi
          </p>
          <p className="mt-1 text-[11px] text-blue-800/80">
            İndirmek istediğiniz davanın &quot;Dosya Görüntüle&quot; butonuna basıp
            Evrak sekmesini açın, ardından yukarıdan &quot;Evrakları Getir&quot;e
            tıklayın.
          </p>
        </div>
      )}

      {/* Artımlı güncelleme / Manifest çubuğu */}
      {flatDocuments.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              {loadedManifest ? (
                <div className="text-[11px] text-emerald-700">
                  <span className="font-semibold">Manifest aktif:</span>{' '}
                  {loadedManifest.downloadedEvrakIds.length} eski evrak ({newCount} yeni)
                  <button
                    type="button"
                    onClick={onClearManifest}
                    className="ml-2 underline hover:text-emerald-900"
                  >
                    Kaldır
                  </button>
                </div>
              ) : (
                <div className="text-[11px] text-slate-600">
                  Artımlı indirme için önceki{' '}
                  <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">
                    _manifest.json
                  </code>{' '}
                  veya{' '}
                  <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">
                    .zip
                  </code>{' '}
                  yükleyebilirsiniz.
                </div>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {manifestIds.size > 0 && (
                <button
                  type="button"
                  onClick={onSelectOnlyNew}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-100"
                >
                  <Sparkles className="h-3 w-3" />
                  Sadece Yeni ({newCount})
                </button>
              )}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                <Upload className="h-3 w-3" />
                Manifest / ZIP
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.zip"
                onChange={handleManifestFile}
                className="hidden"
              />
            </div>
          </div>
          {manifestError && (
            <p className="mt-1.5 text-[11px] text-rose-600">{manifestError}</p>
          )}
        </div>
      )}

      {/* Ağaç listesi */}
      {flatDocuments.length > 0 && (
        <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="flex flex-col gap-2 border-b border-slate-200 p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Evrak adı, türü, no veya tarih ara…"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onSelectAll}
                  className="font-medium text-blue-700 hover:underline"
                >
                  Tümünü Seç
                </button>
                <span className="text-slate-300">|</span>
                <button
                  type="button"
                  onClick={onClearSelection}
                  className="font-medium text-slate-600 hover:underline"
                >
                  Temizle
                </button>
              </div>
              <span className="font-medium text-slate-700">
                {selectedIds.size} / {flatDocuments.length} seçili
              </span>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-1.5">
            {filteredTree.length > 0 ? (
              filteredTree.map((node) => renderNode(node, 0))
            ) : (
              <p className="p-4 text-center text-xs text-slate-500">
                Aramayla eşleşen evrak bulunamadı.
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 border-t border-slate-200 bg-slate-50 p-2.5">
            <button
              type="button"
              onClick={onEnqueue}
              disabled={selectedIds.size === 0 || !activeCase}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              <ListPlus className="h-3.5 w-3.5" />
              Kuyruğa Ekle
            </button>
            <button
              type="button"
              onClick={onStartNow}
              disabled={selectedIds.size === 0 || !activeCase || busy}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              İndirmeyi Başlat
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
