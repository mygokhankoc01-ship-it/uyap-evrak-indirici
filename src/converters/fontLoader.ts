export interface FontBundle {
  regular: Uint8Array;
  bold: Uint8Array;
  italic: Uint8Array;
  boldItalic: Uint8Array;
}

export const FONT_FILES = {
  regular: 'Tinos-Regular.ttf',
  bold: 'Tinos-Bold.ttf',
  italic: 'Tinos-Italic.ttf',
  boldItalic: 'Tinos-BoldItalic.ttf',
} as const;

export type FontFileLoader = (fileName: string) => Promise<Uint8Array>;

let cachedBundle: FontBundle | null = null;

function isFontBundle(value: unknown): value is FontBundle {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    v.regular instanceof Uint8Array &&
    v.bold instanceof Uint8Array &&
    v.italic instanceof Uint8Array &&
    v.boldItalic instanceof Uint8Array
  );
}

async function defaultFetchFontFile(fileName: string): Promise<Uint8Array> {
  const url =
    typeof chrome !== 'undefined' && chrome.runtime?.getURL
      ? chrome.runtime.getURL(`fonts/${fileName}`)
      : `/fonts/${fileName}`;

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Yerel font yüklenemedi: ${fileName} (HTTP ${response.status})`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * `public/fonts/` altındaki Türkçe karakter destekli Tinos TTF font ailesini yükler.
 * - Eklenti bağlamında argümansız çağrıldığında bellek içi önbellek kullanır.
 * - Node.js testleri / CLI scriptleri için dışarıdan `FontBundle` veya `FontFileLoader` kabul eder.
 */
export async function loadLocalTurkishFonts(
  source?: FontBundle | FontFileLoader
): Promise<FontBundle> {
  if (isFontBundle(source)) {
    return source;
  }

  if (!source && cachedBundle) {
    return cachedBundle;
  }

  const loader = source ?? defaultFetchFontFile;
  const [regular, bold, italic, boldItalic] = await Promise.all([
    loader(FONT_FILES.regular),
    loader(FONT_FILES.bold),
    loader(FONT_FILES.italic),
    loader(FONT_FILES.boldItalic),
  ]);

  const bundle: FontBundle = { regular, bold, italic, boldItalic };
  if (!source) {
    cachedBundle = bundle;
  }
  return bundle;
}

export function clearFontCache(): void {
  cachedBundle = null;
}
