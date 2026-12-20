import { RotateCcw, Trash2 } from 'lucide-react';
import type { ConversionMode, DownloadManifest, OutputMode } from '../../types/download';
import type { ExtensionSettings } from '../../services/settingsStore';

interface SettingsPanelProps {
  settings: ExtensionSettings;
  savedManifests: DownloadManifest[];
  onChange: (next: ExtensionSettings) => void;
  onReset: () => void;
  onApplyManifest: (manifest: DownloadManifest) => void;
  onDeleteManifest: (dosyaId: string) => void;
}

const CONVERSION_MODES: Array<{
  value: ConversionMode;
  title: string;
  desc: string;
}> = [
  {
    value: 'original_only',
    title: 'Sadece Orijinal',
    desc: 'Tüm evrakları UYAP’tan geldiği biçimiyle (.udf, .tif, .pdf vb.) kaydeder.',
  },
  {
    value: 'pdf_only',
    title: 'Sadece PDF',
    desc: '.udf ve .tif/.tiff dosyalarını yerel olarak PDF’e çevirir; diğerlerini olduğu gibi korur.',
  },
  {
    value: 'original_and_pdf',
    title: 'Orijinal + PDF (Önerilen)',
    desc: 'Hukuki/e-imza geçerliliği için orijinalleri korur, PDF kopyalarını da ekler.',
  },
];

export function SettingsPanel({
  settings,
  savedManifests,
  onChange,
  onReset,
  onApplyManifest,
  onDeleteManifest,
}: SettingsPanelProps) {
  const fsaSupported = typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';

  const updateConversion = (patch: Partial<ExtensionSettings['conversion']>) => {
    onChange({
      ...settings,
      conversion: { ...settings.conversion, ...patch },
    });
  };

  const updateRateLimit = (patch: Partial<ExtensionSettings['rateLimit']>) => {
    onChange({
      ...settings,
      rateLimit: { ...settings.rateLimit, ...patch },
    });
  };

  const updateOutputMode = (outputMode: OutputMode) => {
    onChange({ ...settings, outputMode });
  };

  return (
    <div className="space-y-3">
      {/* Dönüştürme Modu */}
      <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
        <h2 className="text-xs font-semibold text-slate-900">
          Dönüştürme Modu (Yerel / Çevrimdışı)
        </h2>
        <div className="mt-2 space-y-1.5">
          {CONVERSION_MODES.map((item) => {
            const active = settings.conversion.mode === item.value;
            return (
              <label
                key={item.value}
                className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2 transition ${
                  active
                    ? 'border-blue-600 bg-blue-50/50'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="conversionMode"
                  checked={active}
                  onChange={() => updateConversion({ mode: item.value })}
                  className="mt-0.5 text-blue-700"
                />
                <div>
                  <div className="text-xs font-medium text-slate-900">
                    {item.title}
                  </div>
                  <div className="text-[11px] text-slate-500">{item.desc}</div>
                </div>
              </label>
            );
          })}
        </div>

        <div className="mt-2.5 space-y-1.5 border-t border-slate-100 pt-2.5 text-xs">
          <label className="flex cursor-pointer items-center gap-2 text-slate-700">
            <input
              type="checkbox"
              checked={settings.conversion.addEsignNote}
              onChange={(e) => updateConversion({ addEsignNote: e.target.checked })}
              className="rounded border-slate-300 text-blue-700"
            />
            <span>İmzalı (.sgn) UDF’lerde PDF’e e-imza bilgi notu ekle</span>
          </label>
          <label
            className={`flex cursor-pointer items-center gap-2 ${
              settings.conversion.mode === 'original_and_pdf'
                ? 'text-slate-700'
                : 'text-slate-400'
            }`}
          >
            <input
              type="checkbox"
              disabled={settings.conversion.mode !== 'original_and_pdf'}
              checked={settings.conversion.pdfSubfolder}
              onChange={(e) => updateConversion({ pdfSubfolder: e.target.checked })}
              className="rounded border-slate-300 text-blue-700"
            />
            <span>
              PDF kopyalarını ayrı bir{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">
                PDF/
              </code>{' '}
              alt klasöründe topla
            </span>
          </label>
        </div>
      </section>

      {/* Çıktı Modu */}
      <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
        <h2 className="text-xs font-semibold text-slate-900">Çıktı Modu</h2>
        <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
          <button
            type="button"
            onClick={() => updateOutputMode('zip')}
            className={`rounded-lg border px-2.5 py-2 text-left transition ${
              settings.outputMode === 'zip'
                ? 'border-blue-600 bg-blue-50 text-blue-900'
                : 'border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <div className="font-semibold">ZIP Arşivi</div>
            <div className="text-[10px] opacity-80">Tek düzenli .zip dosyası</div>
          </button>
          <button
            type="button"
            disabled={!fsaSupported}
            onClick={() => updateOutputMode('filesystem')}
            className={`rounded-lg border px-2.5 py-2 text-left transition disabled:opacity-50 ${
              settings.outputMode === 'filesystem'
                ? 'border-blue-600 bg-blue-50 text-blue-900'
                : 'border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <div className="font-semibold">Yerel Klasör</div>
            <div className="text-[10px] opacity-80">
              {fsaSupported ? 'Seçilen klasöre yaz' : 'Desteklenmiyor'}
            </div>
          </button>
        </div>
      </section>

      {/* Hız Sınırı Ayarları */}
      <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-900">
            UYAP Engel Koruması (Hız Sınırı)
          </h2>
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-800"
          >
            <RotateCcw className="h-3 w-3" />
            Varsayılan
          </button>
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-2 text-[11px]">
          <label className="space-y-1">
            <span className="text-slate-600">Min. Bekleme (ms)</span>
            <input
              type="number"
              min={0}
              step={100}
              value={settings.rateLimit.minDelayMs}
              onChange={(e) => updateRateLimit({ minDelayMs: Number(e.target.value) })}
              className="w-full rounded-md border border-slate-200 px-2 py-1 text-xs"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-600">Maks. Bekleme (ms)</span>
            <input
              type="number"
              min={0}
              step={100}
              value={settings.rateLimit.maxDelayMs}
              onChange={(e) => updateRateLimit({ maxDelayMs: Number(e.target.value) })}
              className="w-full rounded-md border border-slate-200 px-2 py-1 text-xs"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-600">Mola Aralığı (evrak)</span>
            <input
              type="number"
              min={0}
              step={1}
              value={settings.rateLimit.batchSize}
              onChange={(e) => updateRateLimit({ batchSize: Number(e.target.value) })}
              className="w-full rounded-md border border-slate-200 px-2 py-1 text-xs"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-600">Mola Süresi (ms)</span>
            <input
              type="number"
              min={0}
              step={500}
              value={settings.rateLimit.batchPauseMaxMs}
              onChange={(e) => {
                const val = Number(e.target.value);
                updateRateLimit({
                  batchPauseMinMs: Math.round(val * 0.65),
                  batchPauseMaxMs: val,
                });
              }}
              className="w-full rounded-md border border-slate-200 px-2 py-1 text-xs"
            />
          </label>
        </div>
      </section>

      {/* Kaydedilmiş İndirme Geçmişi (Manifestler) */}
      <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
        <h2 className="text-xs font-semibold text-slate-900">
          Kaydedilmiş Manifest Geçmişi ({savedManifests.length})
        </h2>
        {savedManifests.length === 0 ? (
          <p className="mt-1.5 text-[11px] text-slate-500">
            Henüz tamamlanmış dava indirmesi yok.
          </p>
        ) : (
          <div className="mt-2 space-y-1.5">
            {savedManifests.map((m) => (
              <div
                key={m.dosyaId}
                className="flex items-center justify-between gap-2 rounded-md border border-slate-100 bg-slate-50 px-2 py-1.5 text-[11px]"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-slate-800">
                    {m.mahkemeAdi} {m.esasNo}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {m.downloadedEvrakIds.length} evrak ·{' '}
                    {new Date(m.exportedAt).toLocaleDateString('tr-TR')}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onApplyManifest(m)}
                    className="rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-blue-700 ring-1 ring-blue-200 hover:bg-blue-50"
                  >
                    Uygula
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteManifest(m.dosyaId)}
                    className="text-slate-400 hover:text-rose-600"
                    title="Geçmişten sil"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
