import fontkit from '@pdf-lib/fontkit';
import { DOMParser as XmlDomParser } from '@xmldom/xmldom';
import JSZip from 'jszip';
import { PDFDocument, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from 'pdf-lib';
import { base64ToUint8Array } from '../utils/base64';
import { loadLocalTurkishFonts, type FontBundle } from './fontLoader';

export interface UdfToPdfOptions {
  addEsignNote: boolean;
  fonts?: FontBundle;
}

export interface UdfToPdfOutput {
  pdfBytes: Uint8Array;
  hasEsign: boolean;
  pageCount: number;
}

interface TextStyle {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  size: number;
  color: RGB;
}

interface TextRun {
  kind: 'text';
  text: string;
  style: TextStyle;
}

interface ImageRun {
  kind: 'image';
  base64: string;
  width?: number;
  height?: number;
}

type InlineRun = TextRun | ImageRun;

interface ParsedParagraph {
  kind: 'paragraph';
  alignment: 0 | 1 | 2 | 3; // 0=left, 1=center, 2=right, 3=justify
  leftIndent: number;
  rightIndent: number;
  firstLineIndent: number;
  lineSpacing: number;
  spaceAbove: number;
  spaceBelow: number;
  prefixText?: string;
  runs: InlineRun[];
}

interface ParsedTableCell {
  paragraphs: ParsedParagraph[];
  colSpan: number;
  borderNone: boolean;
}

interface ParsedTableRow {
  cells: ParsedTableCell[];
  columnSpans?: number[];
}

interface ParsedTable {
  kind: 'table';
  columnCount: number;
  columnSpans: number[];
  rows: ParsedTableRow[];
  borderNone: boolean;
}

interface UdfDataRowSet {
  tableTag: string;
  rowTag: string;
  rows: Array<Record<string, string>>;
}

interface UdfDataContext {
  hasData: boolean;
  scalars: Map<string, string>;
  groups: Map<string, Map<string, string>>;
  tables: Map<string, UdfDataRowSet[]>;
  allRowSets: UdfDataRowSet[];
}

interface ParsedPageBreak {
  kind: 'page-break';
}

type BlockElement = ParsedParagraph | ParsedTable | ParsedPageBreak;

interface PageFormat {
  width: number;
  height: number;
  leftMargin: number;
  rightMargin: number;
  topMargin: number;
  bottomMargin: number;
  headerOffset: number;
  footerOffset: number;
}

interface EmbeddedFonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  boldItalic: PDFFont;
}

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const DEFAULT_FONT_SIZE = 11;
const ESIGN_NOTE_TEXT =
  'Bu belge elektronik imzalıdır (Doğrulama için orijinal .udf dosyasını saklayınız).';

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function getAttr(el: Element, name: string): string | null {
  const direct = el.getAttribute(name);
  if (direct !== null && direct !== '') return direct;
  const attrs = el.attributes;
  if (!attrs) return null;
  const target = name.toLowerCase();
  for (let i = 0; i < attrs.length; i++) {
    const attr = attrs.item(i);
    if (attr && attr.name.toLowerCase() === target) {
      return attr.value;
    }
  }
  return null;
}

function parseBool(value: string | null, fallback = false): boolean {
  if (value === null) return fallback;
  const lower = value.trim().toLowerCase();
  if (lower === 'true' || lower === '1' || lower === 'yes') return true;
  if (lower === 'false' || lower === '0' || lower === 'no') return false;
  return fallback;
}

function parseNumber(value: string | null, fallback: number): number {
  if (value === null) return fallback;
  const parsed = Number.parseFloat(value.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function decodeHtmlEntitiesSimple(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/**
 * UYAP XML serileştiricisi etiket adlarındaki rakam ve boşlukları X-kodlamasıyla yazar:
 * `0..9 -> Xa..Xj`, boşluk ` -> Xo`.
 */
export function encodeUyapTagName(name: string): string {
  return name.replace(/[0-9 ]/g, (ch) => {
    if (ch === ' ') return 'Xo';
    return 'X' + String.fromCharCode(97 + (ch.charCodeAt(0) - 48));
  });
}

function formatHtmlFieldValue(raw: string): string {
  const decoded = decodeHtmlEntitiesSimple(raw);
  if (!/<(table|tr|td|th|br|p|div)\b/i.test(decoded)) {
    return raw;
  }

  // <imza> gibi HTML tablo içeren alanları temiz satırlar halinde birleştir
  const cellTexts: string[] = [];
  const tdMatches = decoded.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi);
  for (const m of tdMatches) {
    const cleaned = m[1]
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => line.length > 0)
      .join('\n');
    if (cleaned) {
      cellTexts.push(cleaned);
    }
  }

  if (cellTexts.length > 0) {
    return cellTexts.join('\n');
  }

  return decoded
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

function extractNodeFullText(el: Element): string {
  let out = '';
  const nodes = el.childNodes;
  if (!nodes) return out;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes.item(i);
    if (!node) continue;
    if (node.nodeType === 3 || node.nodeType === 4) {
      out += node.nodeValue || '';
    }
  }
  return out;
}

function lookupMapValue(map: Map<string, string>, fieldName: string): string | undefined {
  if (map.has(fieldName)) return map.get(fieldName);
  const encoded = encodeUyapTagName(fieldName);
  if (map.has(encoded)) return map.get(encoded);
  const lower = fieldName.toLowerCase();
  if (map.has(lower)) return map.get(lower);
  const encodedLower = encoded.toLowerCase();
  if (map.has(encodedLower)) return map.get(encodedLower);
  return undefined;
}

function setMapEntry(map: Map<string, string>, key: string, value: string): void {
  map.set(key, value);
  map.set(key.toLowerCase(), value);
}

/**
 * Şablonlu UYAP .udf dosyalarındaki `<data>` bloğunu ayrıştırır.
 * - Yaprak alanlar -> `scalars` (tekrarlı etiketlerde son değer kazanır).
 * - Tekil grup düğümleri (örn. `masrafToplamiparaTGrp`) -> `groups`.
 * - Alt satır içeren tablo düğümleri (örn. `Sabit`, `TabloXb`, `TabloXc`) -> `tables` + `allRowSets`.
 */
export function parseUdfDataContext(doc: Document): UdfDataContext {
  const dataEl = doc.getElementsByTagName('data')[0];
  if (!dataEl) {
    return {
      hasData: false,
      scalars: new Map(),
      groups: new Map(),
      tables: new Map(),
      allRowSets: [],
    };
  }

  const scalars = new Map<string, string>();
  const groups = new Map<string, Map<string, string>>();
  const tables = new Map<string, UdfDataRowSet[]>();
  const allRowSets: UdfDataRowSet[] = [];

  for (const child of getElementChildren(dataEl)) {
    const tag = child.tagName;
    const subElements = getElementChildren(child);

    if (subElements.length === 0) {
      const value = formatHtmlFieldValue(extractNodeFullText(child));
      setMapEntry(scalars, tag, value);
      continue;
    }

    // Alt öğelerden herhangi biri kendi içinde alt eleman içeriyorsa bu bir tablo/liste düğümüdür
    const hasGrandChildren = subElements.some((sub) => getElementChildren(sub).length > 0);
    const allSubAreRowLike = subElements.every((sub) => /^row/i.test(sub.tagName));

    if (hasGrandChildren || allSubAreRowLike) {
      const byRowTag = new Map<string, Array<Record<string, string>>>();
      for (const rowEl of subElements) {
        const fields = getElementChildren(rowEl);
        if (fields.length === 0) continue; // Boş <rowXb /> şablon kalıntısını atla
        const rec: Record<string, string> = {};
        let hasAnyNonEmpty = false;
        for (const fEl of fields) {
          const val = formatHtmlFieldValue(extractNodeFullText(fEl));
          if (val.trim().length > 0) hasAnyNonEmpty = true;
          rec[fEl.tagName] = val;
          rec[fEl.tagName.toLowerCase()] = val;
        }
        if (!hasAnyNonEmpty) continue;
        const list = byRowTag.get(rowEl.tagName) ?? [];
        list.push(rec);
        byRowTag.set(rowEl.tagName, list);
      }

      const rowSets: UdfDataRowSet[] = [];
      for (const [rowTag, rows] of byRowTag.entries()) {
        const set: UdfDataRowSet = { tableTag: tag, rowTag, rows };
        rowSets.push(set);
        allRowSets.push(set);
      }
      if (rowSets.length > 0) {
        tables.set(tag, rowSets);
        tables.set(tag.toLowerCase(), rowSets);
      }
      continue;
    }

    // Tekil grup düğümü (ör. <masrafToplamiparaTGrp><masrafToplami>...</masrafToplami><paraT>TL</paraT></...>)
    const grpMap = new Map<string, string>();
    for (const sub of subElements) {
      const val = formatHtmlFieldValue(extractNodeFullText(sub));
      setMapEntry(grpMap, sub.tagName, val);
    }
    groups.set(tag, grpMap);
    groups.set(tag.toLowerCase(), grpMap);
  }

  return {
    hasData: true,
    scalars,
    groups,
    tables,
    allRowSets,
  };
}

function collectRowFieldNames(rowEl: Element): string[] {
  const names: string[] = [];
  const walk = (el: Element) => {
    if (el.tagName.toLowerCase() === 'field') {
      const fn = getAttr(el, 'fieldName');
      const ft = getAttr(el, 'fieldType');
      if (fn && ft !== '2') {
        names.push(fn);
      }
      return;
    }
    for (const child of getElementChildren(el)) {
      walk(child);
    }
  };
  walk(rowEl);
  return names;
}

function findMatchingRowsForTemplateRow(
  tableName: string | null,
  rowName: string | null,
  rowFieldNames: string[],
  dataCtx: UdfDataContext
): Array<Record<string, string>> {
  if (!dataCtx.hasData || rowFieldNames.length === 0) return [];

  // 1) Tablo adı eşleşmesi (ham, X-kodlu, küçük harf)
  const candidateTableKeys: string[] = [];
  if (tableName) {
    candidateTableKeys.push(tableName, encodeUyapTagName(tableName));
    candidateTableKeys.push(tableName.toLowerCase(), encodeUyapTagName(tableName).toLowerCase());
  }

  const candidateRowKeys = new Set<string>();
  if (rowName) {
    candidateRowKeys.add(rowName.toLowerCase());
    candidateRowKeys.add(encodeUyapTagName(rowName).toLowerCase());
  }

  for (const key of candidateTableKeys) {
    const sets = dataCtx.tables.get(key);
    if (!sets || sets.length === 0) continue;
    const exactRow =
      candidateRowKeys.size > 0
        ? sets.find((s) => candidateRowKeys.has(s.rowTag.toLowerCase()))
        : undefined;
    if (exactRow) return exactRow.rows;

    // Satır adı farklıysa (ör. Tablo2/row1 -> TabloXc/rowXb) alan adlarıyla eşleşen seti seç
    const byFields = sets.find((s) =>
      rowFieldNames.some((fn) => {
        const lower = fn.toLowerCase();
        const enc = encodeUyapTagName(fn).toLowerCase();
        return s.rows.some((r) => lower in r || enc in r);
      })
    );
    if (byFields) return byFields.rows;
    if (sets.length === 1) return sets[0].rows;
  }

  // 2) Genel fallback: tüm rowSet'ler içinde alan adı örtüşmesi en yüksek olanı seç
  let bestSet: UdfDataRowSet | null = null;
  let bestScore = 0;
  for (const set of dataCtx.allRowSets) {
    const sample = set.rows[0];
    if (!sample) continue;
    let score = 0;
    for (const fn of rowFieldNames) {
      const lower = fn.toLowerCase();
      const enc = encodeUyapTagName(fn).toLowerCase();
      if (lower in sample || enc in sample) score++;
    }
    if (score > bestScore && score >= Math.max(1, Math.ceil(rowFieldNames.length / 2))) {
      bestScore = score;
      bestSet = set;
    }
  }

  return bestSet ? bestSet.rows : [];
}

function resolveFieldValue(
  el: Element,
  fullText: string,
  dataCtx: UdfDataContext,
  rowData?: Record<string, string>
): string {
  const placeholderText = readSpanText(el, fullText);
  if (!dataCtx.hasData) {
    return placeholderText;
  }

  const fieldName = getAttr(el, 'fieldName');
  const fieldType = getAttr(el, 'fieldType');
  const groupName = getAttr(el, 'fieldGroupName');

  if (!fieldName) {
    return placeholderText;
  }

  // fieldType="2": koşullu görünür etiket (true ise etiketi göster, değilse gizle)
  if (fieldType === '2') {
    const flag = lookupMapValue(dataCtx.scalars, fieldName);
    if (flag && flag.trim().toLowerCase() === 'true') {
      return placeholderText;
    }
    return '';
  }

  // 1) Tekrarlı tablo satırı içindeki veri
  if (rowData) {
    if (fieldName in rowData) return rowData[fieldName];
    const encoded = encodeUyapTagName(fieldName);
    if (encoded in rowData) return rowData[encoded];
    const lower = fieldName.toLowerCase();
    if (lower in rowData) return rowData[lower];
    const encLower = encoded.toLowerCase();
    if (encLower in rowData) return rowData[encLower];
  }

  // 2) Grup düğümü (ör. masrafToplamiparaTGrp)
  if (groupName) {
    const grp =
      dataCtx.groups.get(groupName) ?? dataCtx.groups.get(groupName.toLowerCase());
    if (!grp) return '';
    return lookupMapValue(grp, fieldName) ?? '';
  }

  // 3) Üst düzey skaler alan (doldurulmamışsa yer tutucu adını basma)
  return lookupMapValue(dataCtx.scalars, fieldName) ?? '';
}

function parseJavaArgbColor(value: string | null, fallback: RGB): RGB {
  if (!value) return fallback;
  const trimmed = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) {
    const r = parseInt(trimmed.slice(1, 3), 16) / 255;
    const g = parseInt(trimmed.slice(3, 5), 16) / 255;
    const b = parseInt(trimmed.slice(5, 7), 16) / 255;
    return rgb(r, g, b);
  }
  const intVal = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(intVal)) return fallback;
  const unsigned = intVal >>> 0;
  const r = ((unsigned >> 16) & 0xff) / 255;
  const g = ((unsigned >> 8) & 0xff) / 255;
  const b = (unsigned & 0xff) / 255;
  return rgb(r, g, b);
}

function getElementChildren(parent: Element): Element[] {
  const result: Element[] = [];
  const children = parent.childNodes;
  if (!children) return result;
  for (let i = 0; i < children.length; i++) {
    const node = children.item(i);
    if (node && node.nodeType === 1) {
      result.push(node as Element);
    }
  }
  return result;
}

function findFirstChildByTag(parent: Element, tagName: string): Element | null {
  const target = tagName.toLowerCase();
  for (const child of getElementChildren(parent)) {
    if (child.tagName.toLowerCase() === target) {
      return child;
    }
  }
  return null;
}

function extractRawText(el: Element): string {
  let out = '';
  const nodes = el.childNodes;
  if (!nodes) return out;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes.item(i);
    if (!node) continue;
    // TEXT_NODE (3) veya CDATA_SECTION_NODE (4)
    if (node.nodeType === 3 || node.nodeType === 4) {
      out += node.nodeValue || '';
    }
  }
  return out;
}

function pickFont(fonts: EmbeddedFonts, style: TextStyle): PDFFont {
  if (style.bold && style.italic) return fonts.boldItalic;
  if (style.bold) return fonts.bold;
  if (style.italic) return fonts.italic;
  return fonts.regular;
}

function sanitizePrintableText(text: string): string {
  return text
    .replace(/\r/g, '')
    .replace(/\t/g, '    ')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
}

function safeMeasureWidth(font: PDFFont, text: string, size: number): number {
  if (!text) return 0;
  try {
    return font.widthOfTextAtSize(text, size);
  } catch {
    let total = 0;
    for (const ch of text) {
      try {
        total += font.widthOfTextAtSize(ch, size);
      } catch {
        total += font.widthOfTextAtSize('?', size);
      }
    }
    return total;
  }
}

const fontCharSetCache = new WeakMap<PDFFont, Set<number>>();

function getSupportedCodePoints(font: PDFFont): Set<number> | null {
  const cached = fontCharSetCache.get(font);
  if (cached) return cached;
  try {
    const arr = font.getCharacterSet();
    if (Array.isArray(arr) && arr.length > 0) {
      const set = new Set<number>(arr);
      fontCharSetCache.set(font, set);
      return set;
    }
  } catch {
    // getCharacterSet desteklenmiyorsa null dön
  }
  return null;
}

const FALLBACK_CHAR_MAP: Record<string, string> = {
  '\u2022': '-',
  '\u2013': '-',
  '\u2014': '-',
  '\u2018': "'",
  '\u2019': "'",
  '\u201c': '"',
  '\u201d': '"',
  '\u2026': '...',
};

function safeTextForFont(font: PDFFont, text: string): string {
  // UYAP e-imzalıdır önündeki ✍ (U+270D), benzeri dingbat kalemler ve
  // Private Use Area (PUA) karakterlerini tofu kutusunu önlemek için temizle.
  const stripped = text.replace(/[\u270d-\u2710\ufe0e\ufe0f\ue000-\uf8ff]/g, '');
  const charSet = getSupportedCodePoints(font);

  let out = '';
  for (const ch of stripped) {
    if (ch === '\n' || ch === ' ') {
      out += ch;
      continue;
    }
    const cp = ch.codePointAt(0);
    if (charSet && cp !== undefined && charSet.has(cp)) {
      out += ch;
      continue;
    }
    if (!charSet) {
      try {
        font.encodeText(ch);
        out += ch;
        continue;
      } catch {
        // Fallback eşlemesine geç
      }
    }
    const mapped = FALLBACK_CHAR_MAP[ch];
    if (mapped) {
      out += mapped;
    }
    // Fontta olmayan nadir sembol/emojileri tofu kutusu basmamak için sessizce atla.
  }
  return out;
}

function resolveDefaultStyle(doc: Document): TextStyle {
  const base: TextStyle = {
    bold: false,
    italic: false,
    underline: false,
    size: DEFAULT_FONT_SIZE,
    color: rgb(0.08, 0.08, 0.08),
  };

  const stylesEl = doc.getElementsByTagName('styles')[0];
  if (!stylesEl) return base;

  const candidates = getElementChildren(stylesEl).filter(
    (el) => el.tagName.toLowerCase() === 'style'
  );
  const defaultStyleEl =
    candidates.find((el) => {
      const name = (getAttr(el, 'name') || '').toLowerCase();
      return name === 'default' || name === 'hvl-default';
    }) ?? candidates[0];

  if (!defaultStyleEl) return base;

  return {
    bold: parseBool(getAttr(defaultStyleEl, 'bold'), base.bold),
    italic: parseBool(getAttr(defaultStyleEl, 'italic'), base.italic),
    underline: parseBool(getAttr(defaultStyleEl, 'underline'), base.underline),
    size: Math.min(28, Math.max(7, parseNumber(getAttr(defaultStyleEl, 'size'), base.size))),
    color: parseJavaArgbColor(getAttr(defaultStyleEl, 'foreground'), base.color),
  };
}

function resolvePageFormat(doc: Document): PageFormat {
  const defaults: PageFormat = {
    width: A4_WIDTH,
    height: A4_HEIGHT,
    leftMargin: 56,
    rightMargin: 56,
    topMargin: 54,
    bottomMargin: 54,
    headerOffset: 24,
    footerOffset: 24,
  };

  const pageFormatEl = doc.getElementsByTagName('pageFormat')[0];
  if (!pageFormatEl) return defaults;

  const mediaSize = getAttr(pageFormatEl, 'mediaSizeName');
  let width = A4_WIDTH;
  let height = A4_HEIGHT;
  if (mediaSize === '2' || (mediaSize || '').toLowerCase().includes('letter')) {
    width = 612;
    height = 792;
  }

  const orientation = getAttr(pageFormatEl, 'paperOrientation');
  if (orientation === '2' || (orientation || '').toLowerCase() === 'landscape') {
    const tmp = width;
    width = height;
    height = tmp;
  }

  const leftMargin = Math.max(20, Math.min(140, parseNumber(getAttr(pageFormatEl, 'leftMargin'), defaults.leftMargin)));
  const rightMargin = Math.max(20, Math.min(140, parseNumber(getAttr(pageFormatEl, 'rightMargin'), defaults.rightMargin)));
  const topMargin = Math.max(20, Math.min(150, parseNumber(getAttr(pageFormatEl, 'topMargin'), defaults.topMargin)));
  const bottomMargin = Math.max(20, Math.min(150, parseNumber(getAttr(pageFormatEl, 'bottomMargin'), defaults.bottomMargin)));
  const headerOffset = Math.max(10, Math.min(topMargin - 6, parseNumber(getAttr(pageFormatEl, 'headerFOffset'), defaults.headerOffset)));
  const footerOffset = Math.max(10, Math.min(bottomMargin - 6, parseNumber(getAttr(pageFormatEl, 'footerFOffset'), defaults.footerOffset)));

  return {
    width,
    height,
    leftMargin,
    rightMargin,
    topMargin,
    bottomMargin,
    headerOffset,
    footerOffset,
  };
}

function readSpanText(el: Element, fullText: string): string {
  const startRaw = getAttr(el, 'startOffset');
  const lenRaw = getAttr(el, 'length');
  if (startRaw !== null && lenRaw !== null) {
    const start = Number.parseInt(startRaw, 10);
    const len = Number.parseInt(lenRaw, 10);
    if (Number.isFinite(start) && Number.isFinite(len) && start >= 0 && len > 0) {
      return fullText.slice(start, start + len);
    }
  }
  const inline = extractRawText(el);
  if (inline) return inline;
  const tag = el.tagName.toLowerCase();
  if (tag === 'tab') return '\t';
  if (tag === 'space') return ' ';
  return '';
}

function parseInlineStyle(el: Element, baseStyle: TextStyle): TextStyle {
  return {
    bold: parseBool(getAttr(el, 'bold'), baseStyle.bold),
    italic: parseBool(getAttr(el, 'italic'), baseStyle.italic),
    underline: parseBool(getAttr(el, 'underline'), baseStyle.underline),
    size: Math.min(
      36,
      Math.max(6, parseNumber(getAttr(el, 'size'), baseStyle.size))
    ),
    color: parseJavaArgbColor(getAttr(el, 'foreground'), baseStyle.color),
  };
}

function parseParagraph(
  el: Element,
  fullText: string,
  defaultStyle: TextStyle,
  listIndexRef: { count: number },
  dataCtx: UdfDataContext,
  rowData?: Record<string, string>
): ParsedParagraph {
  const alignVal = parseNumber(getAttr(el, 'Alignment'), 0);
  const alignment: 0 | 1 | 2 | 3 =
    alignVal === 1 || alignVal === 2 || alignVal === 3 ? alignVal : 0;

  const leftIndent = Math.max(0, Math.min(200, parseNumber(getAttr(el, 'LeftIndent'), 0)));
  const rightIndent = Math.max(0, Math.min(200, parseNumber(getAttr(el, 'RightIndent'), 0)));
  const firstLineIndent = Math.max(-60, Math.min(120, parseNumber(getAttr(el, 'FirstLineIndent'), 0)));
  const rawLineSpacing = parseNumber(getAttr(el, 'LineSpacing'), 0);
  const lineSpacing =
    rawLineSpacing > 0.2
      ? Math.min(2.5, Math.max(1.0, rawLineSpacing + (rawLineSpacing < 0.8 ? 1 : 0)))
      : 1.25;
  const spaceAbove = Math.max(0, Math.min(48, parseNumber(getAttr(el, 'SpaceAbove'), 0)));
  const spaceBelow = Math.max(0, Math.min(48, parseNumber(getAttr(el, 'SpaceBelow'), 2)));

  let prefixText: string | undefined;
  if (parseBool(getAttr(el, 'Bulleted'), false)) {
    prefixText = '• ';
    listIndexRef.count = 0;
  } else if (parseBool(getAttr(el, 'Numbered'), false)) {
    listIndexRef.count += 1;
    prefixText = `${listIndexRef.count}. `;
  } else {
    listIndexRef.count = 0;
  }

  const runs: InlineRun[] = [];
  for (const child of getElementChildren(el)) {
    const tag = child.tagName.toLowerCase();
    if (tag === 'image') {
      const imageData = getAttr(child, 'imageData') || extractRawText(child).trim();
      if (imageData) {
        runs.push({
          kind: 'image',
          base64: imageData.replace(/^data:image\/[a-z0-9+.-]+;base64,/i, ''),
          width: parseNumber(getAttr(child, 'width'), 0) || undefined,
          height: parseNumber(getAttr(child, 'height'), 0) || undefined,
        });
      }
      continue;
    }

    if (tag === 'field') {
      const raw = resolveFieldValue(child, fullText, dataCtx, rowData);
      const cleaned = sanitizePrintableText(raw);
      if (!cleaned) continue;
      runs.push({
        kind: 'text',
        text: cleaned,
        style: parseInlineStyle(child, defaultStyle),
      });
      continue;
    }

    if (tag === 'content' || tag === 'space' || tag === 'tab') {
      const raw = readSpanText(child, fullText);
      const cleaned = sanitizePrintableText(raw);
      if (!cleaned) continue;
      runs.push({
        kind: 'text',
        text: cleaned,
        style: parseInlineStyle(child, defaultStyle),
      });
    }
  }

  if (prefixText) {
    // Eğer tüm paragraf boş field'lardan oluşuyorsa tek başına madde işareti basma
    const hasVisibleContent = runs.some(
      (r) => r.kind === 'image' || r.text.trim().length > 0
    );
    if (hasVisibleContent || !dataCtx.hasData) {
      runs.unshift({
        kind: 'text',
        text: prefixText,
        style: { ...defaultStyle },
      });
    }
  }

  return {
    kind: 'paragraph',
    alignment,
    leftIndent,
    rightIndent,
    firstLineIndent,
    lineSpacing,
    spaceAbove,
    spaceBelow,
    prefixText,
    runs,
  };
}

function parseSpansAttr(raw: string | null): number[] {
  if (!raw) return [];
  return raw
    .split(/[\s,;]+/)
    .map((part) => Number.parseFloat(part))
    .filter((n) => Number.isFinite(n) && n > 0);
}

function parseTable(
  el: Element,
  fullText: string,
  defaultStyle: TextStyle,
  dataCtx: UdfDataContext
): ParsedTable {
  const tableName = getAttr(el, 'tableName');
  const columnCountAttr = Number.parseInt(getAttr(el, 'columnCount') || '0', 10);
  const parsedSpans = parseSpansAttr(getAttr(el, 'columnSpans'));

  const tableBorder = (getAttr(el, 'border') || '').toLowerCase();
  const tableBorderNone = tableBorder === 'bordernone' || tableBorder === 'none';

  const rows: ParsedTableRow[] = [];
  let maxCols = Math.max(columnCountAttr, parsedSpans.length, 1);
  const listRef = { count: 0 };

  const buildRowFromElement = (
    rowEl: Element,
    rowData?: Record<string, string>
  ): ParsedTableRow => {
    const rowSpans = parseSpansAttr(getAttr(rowEl, 'columnSpans'));
    const cells: ParsedTableCell[] = [];
    for (const cellEl of getElementChildren(rowEl)) {
      if (cellEl.tagName.toLowerCase() !== 'cell') continue;
      const colSpan = Math.max(
        1,
        Number.parseInt(getAttr(cellEl, 'colSpan') || getAttr(cellEl, 'columnSpan') || '1', 10) || 1
      );
      const cellBorder = (getAttr(cellEl, 'border') || '').toLowerCase();
      const borderNone =
        tableBorderNone || cellBorder === 'bordernone' || cellBorder === 'none';

      const paragraphs: ParsedParagraph[] = [];
      for (const pEl of getElementChildren(cellEl)) {
        if (pEl.tagName.toLowerCase() === 'paragraph') {
          paragraphs.push(
            parseParagraph(pEl, fullText, defaultStyle, listRef, dataCtx, rowData)
          );
        }
      }
      if (paragraphs.length === 0) {
        paragraphs.push({
          kind: 'paragraph',
          alignment: 0,
          leftIndent: 0,
          rightIndent: 0,
          firstLineIndent: 0,
          lineSpacing: 1.2,
          spaceAbove: 0,
          spaceBelow: 0,
          runs: [],
        });
      }
      cells.push({ paragraphs, colSpan, borderNone });
    }
    const rowCols = cells.reduce((sum, c) => sum + c.colSpan, 0);
    if (rowCols > maxCols) maxCols = rowCols;
    return {
      cells,
      columnSpans: rowSpans.length === cells.length ? rowSpans : undefined,
    };
  };

  for (const child of getElementChildren(el)) {
    if (child.tagName.toLowerCase() !== 'row') continue;
    const rowName = getAttr(child, 'rowName');
    const rowFieldNames = collectRowFieldNames(child);
    const dataRows = findMatchingRowsForTemplateRow(
      tableName,
      rowName,
      rowFieldNames,
      dataCtx
    );

    if (dataRows.length > 0) {
      for (const rec of dataRows) {
        rows.push(buildRowFromElement(child, rec));
      }
    } else {
      rows.push(buildRowFromElement(child));
    }
  }

  const columnSpans =
    parsedSpans.length === maxCols
      ? parsedSpans
      : Array.from({ length: maxCols }, () => 1);

  return {
    kind: 'table',
    columnCount: maxCols,
    columnSpans,
    rows,
    borderNone: tableBorderNone,
  };
}

function parseElementsList(
  parent: Element,
  fullText: string,
  defaultStyle: TextStyle,
  dataCtx: UdfDataContext
): BlockElement[] {
  const blocks: BlockElement[] = [];
  const listRef = { count: 0 };

  for (const child of getElementChildren(parent)) {
    const tag = child.tagName.toLowerCase();
    if (tag === 'paragraph') {
      blocks.push(parseParagraph(child, fullText, defaultStyle, listRef, dataCtx));
    } else if (tag === 'table') {
      listRef.count = 0;
      blocks.push(parseTable(child, fullText, defaultStyle, dataCtx));
    } else if (tag === 'page-break') {
      listRef.count = 0;
      blocks.push({ kind: 'page-break' });
    }
  }

  return blocks;
}

interface StyledFragment {
  text: string;
  style: TextStyle;
  font: PDFFont;
  width: number;
  isSpace: boolean;
}

interface WrappedLine {
  fragments: StyledFragment[];
  width: number;
  maxSize: number;
  isHardBreak: boolean;
  isFirstLine: boolean;
}

function splitLongToken(
  token: string,
  style: TextStyle,
  font: PDFFont,
  maxWidth: number
): string[] {
  const parts: string[] = [];
  let current = '';
  for (const ch of token) {
    const next = current + ch;
    if (current.length > 0 && safeMeasureWidth(font, next, style.size) > maxWidth) {
      parts.push(current);
      current = ch;
    } else {
      current = next;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function wrapParagraphTextRuns(
  runs: TextRun[],
  fonts: EmbeddedFonts,
  firstLineMaxWidth: number,
  bodyMaxWidth: number,
  defaultSize: number
): WrappedLine[] {
  const tokens: StyledFragment[] = [];

  for (const run of runs) {
    const font = pickFont(fonts, run.style);
    const cleaned = safeTextForFont(font, run.text);
    const subLines = cleaned.split('\n');

    for (let li = 0; li < subLines.length; li++) {
      if (li > 0) {
        tokens.push({
          text: '\n',
          style: run.style,
          font,
          width: 0,
          isSpace: false,
        });
      }
      const lineStr = subLines[li];
      if (!lineStr) continue;

      const parts = lineStr.split(/(\s+)/);
      for (const part of parts) {
        if (!part) continue;
        const isSpace = /^\s+$/.test(part);
        const w = safeMeasureWidth(font, part, run.style.size);
        if (!isSpace && w > Math.max(24, bodyMaxWidth)) {
          const broken = splitLongToken(part, run.style, font, Math.max(24, bodyMaxWidth));
          for (const piece of broken) {
            tokens.push({
              text: piece,
              style: run.style,
              font,
              width: safeMeasureWidth(font, piece, run.style.size),
              isSpace: false,
            });
          }
        } else {
          tokens.push({
            text: part,
            style: run.style,
            font,
            width: w,
            isSpace,
          });
        }
      }
    }
  }

  const lines: WrappedLine[] = [];
  let current: StyledFragment[] = [];
  let currentWidth = 0;
  let currentMaxSize = defaultSize;
  let isFirstLine = true;

  const flush = (isHardBreak: boolean) => {
    while (current.length > 0 && current[current.length - 1].isSpace) {
      currentWidth -= current[current.length - 1].width;
      current.pop();
    }
    lines.push({
      fragments: current,
      width: Math.max(0, currentWidth),
      maxSize: currentMaxSize,
      isHardBreak,
      isFirstLine,
    });
    current = [];
    currentWidth = 0;
    currentMaxSize = defaultSize;
    isFirstLine = false;
  };

  for (const token of tokens) {
    if (token.text === '\n') {
      flush(true);
      continue;
    }

    const lineMaxWidth = Math.max(
      24,
      isFirstLine ? firstLineMaxWidth : bodyMaxWidth
    );

    if (current.length === 0 && token.isSpace) {
      continue;
    }

    if (current.length > 0 && !token.isSpace && currentWidth + token.width > lineMaxWidth) {
      flush(false);
    }

    current.push(token);
    currentWidth += token.width;
    if (token.style.size > currentMaxSize) {
      currentMaxSize = token.style.size;
    }
  }

  if (current.length > 0 || lines.length === 0) {
    flush(true);
  }

  return lines;
}

function drawWrappedLine(
  page: PDFPage,
  line: WrappedLine,
  xBase: number,
  yBaseline: number,
  maxWidth: number,
  alignment: 0 | 1 | 2 | 3,
  firstLineIndent: number
): void {
  if (line.fragments.length === 0) return;

  const lineStart = xBase + (line.isFirstLine ? firstLineIndent : 0);
  let x = lineStart;
  let extraSpacePerGap = 0;

  if (alignment === 1) {
    x = lineStart + Math.max(0, (maxWidth - line.width) / 2);
  } else if (alignment === 2) {
    x = lineStart + Math.max(0, maxWidth - line.width);
  } else if (alignment === 3 && !line.isHardBreak) {
    const spaceCount = line.fragments.filter((f) => f.isSpace).length;
    if (spaceCount > 0 && maxWidth > line.width) {
      extraSpacePerGap = Math.min(18, (maxWidth - line.width) / spaceCount);
    }
  }

  for (const frag of line.fragments) {
    const drawWidth = frag.width + (frag.isSpace ? extraSpacePerGap : 0);
    if (!frag.isSpace || frag.style.underline) {
      page.drawText(frag.text, {
        x,
        y: yBaseline,
        size: frag.style.size,
        font: frag.font,
        color: frag.style.color,
      });
    }
    if (frag.style.underline && drawWidth > 0) {
      const underlineY = yBaseline - Math.max(1.2, frag.style.size * 0.12);
      page.drawLine({
        start: { x, y: underlineY },
        end: { x: x + drawWidth, y: underlineY },
        thickness: Math.max(0.5, frag.style.size * 0.06),
        color: frag.style.color,
      });
    }
    x += drawWidth;
  }
}

async function embedInlineImage(
  pdfDoc: PDFDocument,
  base64: string
): Promise<PDFImage | null> {
  try {
    const bytes = base64ToUint8Array(base64);
    if (bytes.length < 4) return null;
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return await pdfDoc.embedPng(bytes);
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      return await pdfDoc.embedJpg(bytes);
    }
    // Format belirsizse PNG ardından JPEG dene
    try {
      return await pdfDoc.embedPng(bytes);
    } catch {
      return await pdfDoc.embedJpg(bytes);
    }
  } catch {
    return null;
  }
}

function renderHeaderFooterBlocks(
  pages: PDFPage[],
  blocks: BlockElement[],
  fonts: EmbeddedFonts,
  pageFormat: PageFormat,
  isHeader: boolean
): void {
  if (blocks.length === 0) return;
  const maxWidth = pageFormat.width - pageFormat.leftMargin - pageFormat.rightMargin;
  const textParagraphs = blocks.filter((b): b is ParsedParagraph => b.kind === 'paragraph');
  if (textParagraphs.length === 0) return;

  for (const page of pages) {
    let cursorY = isHeader
      ? pageFormat.height - pageFormat.headerOffset - 10
      : pageFormat.footerOffset + 12;

    for (const p of textParagraphs) {
      const textRuns = p.runs.filter((r): r is TextRun => r.kind === 'text');
      const lines = wrapParagraphTextRuns(
        textRuns,
        fonts,
        maxWidth,
        maxWidth,
        DEFAULT_FONT_SIZE - 2
      );
      for (const line of lines) {
        const lineHeight = Math.max(10, line.maxSize * 1.15);
        drawWrappedLine(
          page,
          line,
          pageFormat.leftMargin,
          cursorY,
          maxWidth,
          p.alignment,
          0
        );
        cursorY -= lineHeight;
      }
    }
  }
}

/**
 * UYAP `.udf` (ZIP + content.xml + opsiyonel sign.sgn) dosyasını
 * yerel Türkçe TTF fontlarla PDF'e dönüştürür.
 */
export async function convertUdfToPdf(
  udfBytes: Uint8Array,
  options: UdfToPdfOptions
): Promise<UdfToPdfOutput> {
  if (!udfBytes || udfBytes.length < 4) {
    throw new Error('Geçersiz veya boş UDF dosyası.');
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(udfBytes);
  } catch {
    throw new Error('UDF dosyası ZIP arşivi olarak açılamadı.');
  }

  let contentEntry: JSZip.JSZipObject | null = null;
  let hasEsign = false;

  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const base = name.split('/').pop()?.toLowerCase() || '';
    if (base === 'content.xml') {
      contentEntry = entry;
    } else if (base === 'sign.sgn' || base.endsWith('.sgn')) {
      hasEsign = true;
    }
  }

  if (!contentEntry) {
    throw new Error('UDF arşivi içinde content.xml bulunamadı.');
  }

  const xmlText = await contentEntry.async('text');
  const parser = new XmlDomParser({
    errorHandler: {
      warning: () => {},
      error: () => {},
      fatalError: () => {},
    },
  });
  const xmlDoc = parser.parseFromString(xmlText, 'text/xml');

  const contentNode = xmlDoc.getElementsByTagName('content')[0];
  const fullText = contentNode ? extractRawText(contentNode) : '';
  const defaultStyle = resolveDefaultStyle(xmlDoc);
  const pageFormat = resolvePageFormat(xmlDoc);
  const dataCtx = parseUdfDataContext(xmlDoc);

  const elementsNode = xmlDoc.getElementsByTagName('elements')[0];
  const blocks = elementsNode
    ? parseElementsList(elementsNode, fullText, defaultStyle, dataCtx)
    : [];

  const headerNode = xmlDoc.getElementsByTagName('header')[0];
  const footerNode = xmlDoc.getElementsByTagName('footer')[0];
  const headerBlocks = headerNode
    ? parseElementsList(
        headerNode,
        fullText,
        { ...defaultStyle, size: Math.max(8, defaultStyle.size - 2) },
        dataCtx
      )
    : [];
  const footerBlocks = footerNode
    ? parseElementsList(
        footerNode,
        fullText,
        { ...defaultStyle, size: Math.max(8, defaultStyle.size - 2) },
        dataCtx
      )
    : [];

  const fontBundle = await loadLocalTurkishFonts(options.fonts);
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  const embeddedFonts: EmbeddedFonts = {
    regular: await pdfDoc.embedFont(toArrayBuffer(fontBundle.regular), { subset: true }),
    bold: await pdfDoc.embedFont(toArrayBuffer(fontBundle.bold), { subset: true }),
    italic: await pdfDoc.embedFont(toArrayBuffer(fontBundle.italic), { subset: true }),
    boldItalic: await pdfDoc.embedFont(toArrayBuffer(fontBundle.boldItalic), { subset: true }),
  };

  const pages: PDFPage[] = [];
  let page = pdfDoc.addPage([pageFormat.width, pageFormat.height]);
  pages.push(page);

  const contentWidth = pageFormat.width - pageFormat.leftMargin - pageFormat.rightMargin;
  const bottomLimit = pageFormat.bottomMargin;
  let cursorY = pageFormat.height - pageFormat.topMargin;

  const newPage = () => {
    page = pdfDoc.addPage([pageFormat.width, pageFormat.height]);
    pages.push(page);
    cursorY = pageFormat.height - pageFormat.topMargin;
  };

  const ensureSpace = (heightNeeded: number) => {
    if (cursorY - heightNeeded < bottomLimit && cursorY < pageFormat.height - pageFormat.topMargin - 1) {
      newPage();
    }
  };

  // Eğer <elements> boş ama ham <content> doluysa düz metin olarak bas
  if (blocks.length === 0 && fullText.trim().length > 0) {
    blocks.push({
      kind: 'paragraph',
      alignment: 0,
      leftIndent: 0,
      rightIndent: 0,
      firstLineIndent: 0,
      lineSpacing: 1.25,
      spaceAbove: 0,
      spaceBelow: 4,
      runs: [
        {
          kind: 'text',
          text: sanitizePrintableText(fullText),
          style: { ...defaultStyle },
        },
      ],
    });
  }

  for (const block of blocks) {
    if (block.kind === 'page-break') {
      newPage();
      continue;
    }

    if (block.kind === 'paragraph') {
      cursorY -= block.spaceAbove;
      const paraX = pageFormat.leftMargin + block.leftIndent;
      const bodyMaxWidth = Math.max(40, contentWidth - block.leftIndent - block.rightIndent);
      const firstLineMaxWidth = Math.max(40, bodyMaxWidth - block.firstLineIndent);

      // Metin ve görsel parçalarını sırayla işle
      let textBuffer: TextRun[] = [];
      const flushTextBuffer = () => {
        if (textBuffer.length === 0) return;
        const lines = wrapParagraphTextRuns(
          textBuffer,
          embeddedFonts,
          firstLineMaxWidth,
          bodyMaxWidth,
          defaultStyle.size
        );
        for (const line of lines) {
          const lineHeight = Math.max(12, line.maxSize * block.lineSpacing);
          ensureSpace(lineHeight);
          const baselineY = cursorY - line.maxSize;
          drawWrappedLine(
            page,
            line,
            paraX,
            baselineY,
            line.isFirstLine ? firstLineMaxWidth : bodyMaxWidth,
            block.alignment,
            block.firstLineIndent
          );
          cursorY -= lineHeight;
        }
        textBuffer = [];
      };

      for (const run of block.runs) {
        if (run.kind === 'text') {
          textBuffer.push(run);
        } else {
          flushTextBuffer();
          const img = await embedInlineImage(pdfDoc, run.base64);
          if (img) {
            let drawW = run.width || img.width;
            let drawH = run.height || img.height;
            const maxImgH = pageFormat.height - pageFormat.topMargin - pageFormat.bottomMargin - 20;
            if (drawW > bodyMaxWidth) {
              const scale = bodyMaxWidth / drawW;
              drawW *= scale;
              drawH *= scale;
            }
            if (drawH > maxImgH) {
              const scale = maxImgH / drawH;
              drawW *= scale;
              drawH *= scale;
            }
            ensureSpace(drawH + 6);
            const imgX =
              block.alignment === 1
                ? paraX + (bodyMaxWidth - drawW) / 2
                : block.alignment === 2
                  ? paraX + (bodyMaxWidth - drawW)
                  : paraX;
            page.drawImage(img, {
              x: imgX,
              y: cursorY - drawH,
              width: drawW,
              height: drawH,
            });
            cursorY -= drawH + 4;
          }
        }
      }

      if (block.runs.length === 0) {
        const emptyHeight = defaultStyle.size * block.lineSpacing;
        ensureSpace(emptyHeight);
        cursorY -= emptyHeight;
      } else {
        flushTextBuffer();
      }

      cursorY -= block.spaceBelow;
      continue;
    }

    if (block.kind === 'table') {
      const totalWeight = block.columnSpans.reduce((sum, w) => sum + w, 0) || 1;
      const colWidths = block.columnSpans.map((w) => (w / totalWeight) * contentWidth);
      const cellPadding = 4;

      for (const row of block.rows) {
        const effectiveColSpans =
          row.columnSpans && row.columnSpans.length === row.cells.length
            ? row.columnSpans
            : block.columnSpans;
        const effectiveTotalWeight =
          effectiveColSpans.reduce((sum, w) => sum + w, 0) || 1;
        const effectiveColWidths = effectiveColSpans.map(
          (w) => (w / effectiveTotalWeight) * contentWidth
        );
        const usePerRowWidths =
          row.columnSpans !== undefined && row.columnSpans.length === row.cells.length;

        // Hücre içeriklerini önceden sar ve satır yüksekliğini hesapla
        const measuredCells: Array<{
          x: number;
          width: number;
          borderNone: boolean;
          height: number;
          wrappedParagraphs: Array<{
            alignment: 0 | 1 | 2 | 3;
            lineSpacing: number;
            lines: WrappedLine[];
          }>;
        }> = [];

        let colIndex = 0;
        let rowHeight = 16;

        for (let ci = 0; ci < row.cells.length; ci++) {
          const cell = row.cells[ci];
          let cellX: number;
          let cellW: number;
          if (usePerRowWidths) {
            cellX =
              pageFormat.leftMargin +
              effectiveColWidths.slice(0, ci).reduce((sum, w) => sum + w, 0);
            cellW = Math.max(20, effectiveColWidths[ci]);
          } else {
            const spanWidths = colWidths.slice(colIndex, colIndex + cell.colSpan);
            cellX =
              pageFormat.leftMargin +
              colWidths.slice(0, colIndex).reduce((sum, w) => sum + w, 0);
            cellW = Math.max(
              20,
              spanWidths.reduce((sum, w) => sum + w, 0)
            );
            colIndex += cell.colSpan;
          }

          const innerW = Math.max(10, cellW - cellPadding * 2);
          let cellContentH = cellPadding * 2;
          const wrappedParagraphs: Array<{
            alignment: 0 | 1 | 2 | 3;
            lineSpacing: number;
            lines: WrappedLine[];
          }> = [];

          for (const p of cell.paragraphs) {
            const textRuns = p.runs.filter((r): r is TextRun => r.kind === 'text');
            const lines = wrapParagraphTextRuns(
              textRuns,
              embeddedFonts,
              innerW,
              innerW,
              defaultStyle.size
            );
            for (const line of lines) {
              cellContentH += Math.max(11, line.maxSize * p.lineSpacing);
            }
            wrappedParagraphs.push({
              alignment: p.alignment,
              lineSpacing: p.lineSpacing,
              lines,
            });
          }

          if (cellContentH > rowHeight) {
            rowHeight = cellContentH;
          }

          measuredCells.push({
            x: cellX,
            width: cellW,
            borderNone: cell.borderNone,
            height: cellContentH,
            wrappedParagraphs,
          });
        }

        ensureSpace(rowHeight);
        const rowTopY = cursorY;

        for (const cell of measuredCells) {
          if (!cell.borderNone) {
            page.drawRectangle({
              x: cell.x,
              y: rowTopY - rowHeight,
              width: cell.width,
              height: rowHeight,
              borderWidth: 0.6,
              borderColor: rgb(0.35, 0.35, 0.35),
            });
          }

          let cellY = rowTopY - cellPadding;
          const innerW = Math.max(10, cell.width - cellPadding * 2);

          for (const wp of cell.wrappedParagraphs) {
            for (const line of wp.lines) {
              const lineH = Math.max(11, line.maxSize * wp.lineSpacing);
              drawWrappedLine(
                page,
                line,
                cell.x + cellPadding,
                cellY - line.maxSize,
                innerW,
                wp.alignment,
                0
              );
              cellY -= lineH;
            }
          }
        }

        cursorY -= rowHeight;
      }

      cursorY -= 6;
    }
  }

  // E-imza bilgi notu
  if (hasEsign && options.addEsignNote) {
    const noteSize = 9;
    const notePad = 8;
    const noteLines = wrapParagraphTextRuns(
      [
        {
          kind: 'text',
          text: ESIGN_NOTE_TEXT,
          style: {
            bold: false,
            italic: true,
            underline: false,
            size: noteSize,
            color: rgb(0.12, 0.25, 0.45),
          },
        },
      ],
      embeddedFonts,
      contentWidth - notePad * 2,
      contentWidth - notePad * 2,
      noteSize
    );
    const boxHeight = notePad * 2 + noteLines.length * 12;

    if (cursorY - boxHeight - 12 < bottomLimit) {
      newPage();
    } else {
      cursorY -= 12;
    }

    const boxY = cursorY - boxHeight;
    page.drawRectangle({
      x: pageFormat.leftMargin,
      y: boxY,
      width: contentWidth,
      height: boxHeight,
      color: rgb(0.94, 0.97, 1),
      borderColor: rgb(0.58, 0.72, 0.9),
      borderWidth: 0.8,
    });

    let noteY = boxY + boxHeight - notePad;
    for (const line of noteLines) {
      drawWrappedLine(
        page,
        line,
        pageFormat.leftMargin + notePad,
        noteY - noteSize,
        contentWidth - notePad * 2,
        0,
        0
      );
      noteY -= 12;
    }
  }

  // Üstbilgi ve altbilgi tüm sayfalara uygulanır
  renderHeaderFooterBlocks(pages, headerBlocks, embeddedFonts, pageFormat, true);
  renderHeaderFooterBlocks(pages, footerBlocks, embeddedFonts, pageFormat, false);

  const pdfBytes = await pdfDoc.save();
  return {
    pdfBytes,
    hasEsign,
    pageCount: pages.length,
  };
}

// Eski yardımcı referansı için dışa aktarım
export { findFirstChildByTag };
