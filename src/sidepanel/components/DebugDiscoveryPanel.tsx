import { useEffect, useState } from 'react';
import { Copy, RefreshCw, Trash2 } from 'lucide-react';
import type { ExtensionMessage } from '../../types/messages';
import type { ObservedNetworkRequest } from '../../types/uyap';
import { classifyEndpointKind } from '../../services/discoveryStore';

export function DebugDiscoveryPanel() {
  const [enabled, setEnabled] = useState(false);
  const [events, setEvents] = useState<ObservedNetworkRequest[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  const loadEvents = () => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
    chrome.runtime.sendMessage({ type: 'GET_DISCOVERY_EVENTS' } satisfies ExtensionMessage, (res) => {
      if (chrome.runtime.lastError || !res?.ok || !res.events) return;
      setEvents(res.events as ObservedNetworkRequest[]);
    });
  };

  useEffect(() => {
    loadEvents();
  }, []);

  const toggleDiscovery = async (next: boolean) => {
    setEnabled(next);
    setStatusMsg('');
    if (typeof chrome === 'undefined' || !chrome.tabs?.query) return;
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tabId = tabs[0]?.id;
    if (!tabId) {
      setStatusMsg('Aktif sekme bulunamadı.');
      return;
    }
    try {
      await chrome.tabs.sendMessage(tabId, {
        type: 'SET_DISCOVERY_MODE',
        enabled: next,
      } satisfies ExtensionMessage);
      setStatusMsg(
        next
          ? 'Pasif gözlemci açık. UYAP sayfasında gezinip "Yenile"ye basın.'
          : 'Pasif gözlemci kapatıldı.'
      );
    } catch {
      setStatusMsg('UYAP sekmesine ulaşılamadı. Sayfayı yenileyin.');
    }
  };

  const clearEvents = () => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
    chrome.runtime.sendMessage({ type: 'CLEAR_DISCOVERY_EVENTS' } satisfies ExtensionMessage, () => {
      setEvents([]);
      setExpandedId(null);
    });
  };

  const copyJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(events, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setStatusMsg('Panoya kopyalanamadı.');
    }
  };

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold text-slate-900">
              Pasif Ağ Gözlemcisi (Keşif Modu)
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Yalnızca sınırlı istek meta bilgileri. Ham istek, yanıt ve sorgu değerleri kaydedilmez.
            </p>
          </div>
          <label className="relative inline-flex cursor-pointer items-center">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => void toggleDiscovery(e.target.checked)}
              className="peer sr-only"
            />
            <div className="h-5 w-9 rounded-full bg-slate-200 after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-all peer-checked:bg-blue-700 peer-checked:after:translate-x-4" />
          </label>
        </div>
        {statusMsg && (
          <p className="mt-2 rounded bg-slate-50 px-2 py-1 text-[11px] text-slate-600">
            {statusMsg}
          </p>
        )}
        <div className="mt-2.5 flex items-center gap-1.5">
          <button
            type="button"
            onClick={loadEvents}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3 w-3" />
            Yenile ({events.length})
          </button>
          <button
            type="button"
            onClick={() => void copyJson()}
            disabled={events.length === 0}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Copy className="h-3 w-3" />
            {copied ? 'Kopyalandı' : 'JSON Kopyala'}
          </button>
          <button
            type="button"
            onClick={clearEvents}
            disabled={events.length === 0}
            className="ml-auto inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
          >
            <Trash2 className="h-3 w-3" />
            Temizle
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-xs">
        {events.length === 0 ? (
          <p className="p-4 text-center text-xs text-slate-400">
            Henüz yakalanan istek yok.
          </p>
        ) : (
          <div className="space-y-1.5">
            {events
              .slice()
              .reverse()
              .map((req) => {
                const kind = classifyEndpointKind(req.url);
                const isOpen = expandedId === req.id;
                return (
                  <div
                    key={req.id}
                    className="rounded-md border border-slate-200 bg-slate-50 p-2 text-[10px]"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedId(isOpen ? null : req.id)}
                      className="flex w-full items-center gap-1.5 text-left"
                    >
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono font-semibold text-white">
                        {req.method}
                      </span>
                      <span className="rounded bg-blue-100 px-1.5 py-0.5 font-mono text-blue-800">
                        {req.status}
                      </span>
                      {kind !== 'unknown' && (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-medium text-emerald-800">
                          {kind}
                        </span>
                      )}
                      <span className="truncate font-mono text-slate-700">
                        {req.url}
                      </span>
                    </button>
                    {isOpen && (
                      <div className="mt-2 space-y-1 border-t border-slate-200 pt-1.5 font-mono text-slate-600">
                        {req.requestBodyPreview && (
                          <div className="break-all">
                            <span className="font-semibold text-slate-800">Body:</span>{' '}
                            {req.requestBodyPreview}
                          </div>
                        )}
                        {req.responseContentType && (
                          <div>
                            <span className="font-semibold text-slate-800">Type:</span>{' '}
                            {req.responseContentType}
                          </div>
                        )}
                        {req.responsePreview && (
                          <div className="max-h-24 overflow-y-auto break-all rounded bg-white p-1">
                            {req.responsePreview}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        )}
      </div>
    </div>
  );
}
