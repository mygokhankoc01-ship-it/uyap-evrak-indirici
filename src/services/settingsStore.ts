import {
  DEFAULT_CONVERSION_OPTIONS,
  DEFAULT_RATE_LIMIT_CONFIG,
  type ConversionOptions,
  type OutputMode,
  type RateLimitConfig,
} from '../types/download';

export interface ExtensionSettings {
  conversion: ConversionOptions;
  rateLimit: RateLimitConfig;
  outputMode: OutputMode;
}

const STORAGE_KEY = 'uyap_ext_settings_v1';

export function getDefaultSettings(): ExtensionSettings {
  return {
    conversion: { ...DEFAULT_CONVERSION_OPTIONS },
    rateLimit: { ...DEFAULT_RATE_LIMIT_CONFIG },
    outputMode: 'zip',
  };
}

let memoryFallback: ExtensionSettings = getDefaultSettings();

function hasChromeStorage(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
}

function normalizeRateLimit(raw?: Partial<RateLimitConfig>): RateLimitConfig {
  const minDelayMs = Math.max(0, Number(raw?.minDelayMs ?? DEFAULT_RATE_LIMIT_CONFIG.minDelayMs));
  const maxDelayMs = Math.max(
    minDelayMs,
    Number(raw?.maxDelayMs ?? DEFAULT_RATE_LIMIT_CONFIG.maxDelayMs)
  );
  const batchSize = Math.max(0, Math.round(Number(raw?.batchSize ?? DEFAULT_RATE_LIMIT_CONFIG.batchSize)));
  const batchPauseMinMs = Math.max(
    0,
    Number(raw?.batchPauseMinMs ?? DEFAULT_RATE_LIMIT_CONFIG.batchPauseMinMs)
  );
  const batchPauseMaxMs = Math.max(
    batchPauseMinMs,
    Number(raw?.batchPauseMaxMs ?? DEFAULT_RATE_LIMIT_CONFIG.batchPauseMaxMs)
  );

  return { minDelayMs, maxDelayMs, batchSize, batchPauseMinMs, batchPauseMaxMs };
}

export async function loadSettings(): Promise<ExtensionSettings> {
  const defaults = getDefaultSettings();
  if (!hasChromeStorage()) {
    return memoryFallback;
  }

  const stored = await chrome.storage.local.get(STORAGE_KEY);
  const raw = stored?.[STORAGE_KEY] as Partial<ExtensionSettings> | undefined;
  if (!raw) return defaults;

  return {
    conversion: {
      mode:
        raw.conversion?.mode === 'original_only' ||
        raw.conversion?.mode === 'pdf_only' ||
        raw.conversion?.mode === 'original_and_pdf'
          ? raw.conversion.mode
          : defaults.conversion.mode,
      addEsignNote:
        typeof raw.conversion?.addEsignNote === 'boolean'
          ? raw.conversion.addEsignNote
          : defaults.conversion.addEsignNote,
      pdfSubfolder:
        typeof raw.conversion?.pdfSubfolder === 'boolean'
          ? raw.conversion.pdfSubfolder
          : defaults.conversion.pdfSubfolder,
    },
    rateLimit: normalizeRateLimit(raw.rateLimit),
    outputMode: raw.outputMode === 'filesystem' ? 'filesystem' : 'zip',
  };
}

export async function saveSettings(settings: ExtensionSettings): Promise<ExtensionSettings> {
  const normalized: ExtensionSettings = {
    conversion: { ...settings.conversion },
    rateLimit: normalizeRateLimit(settings.rateLimit),
    outputMode: settings.outputMode === 'filesystem' ? 'filesystem' : 'zip',
  };

  memoryFallback = normalized;
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [STORAGE_KEY]: normalized });
  }
  return normalized;
}

export async function resetSettings(): Promise<ExtensionSettings> {
  const defaults = getDefaultSettings();
  return saveSettings(defaults);
}
