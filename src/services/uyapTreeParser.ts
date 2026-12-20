import type { DocumentNode } from '../types/uyap';
import { formatIsoDate } from '../utils/fileNaming';

export interface ParsedTooltipMeta {
  evrakNo?: string;
  tarih?: string;
  tur?: string;
  gonderen?: string;
  infoText?: string;
}

export interface ParsedTreePage {
  caseName: string;
  pageTotal: number;
  nodes: DocumentNode[];
  flatDocuments: DocumentNode[];
}

function stripQuotes(value: string): string {
  return value.trim().replace(/^['"]+|['"]+$/g, '');
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function normalizeWhitespace(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

export function parsePageTotal(html: string): number {
  const match = html.match(/var\s+pageTotal\s*=\s*(\d+)/);
  if (!match) return 1;
  const parsed = parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

export function parseDosyaMetaFromHtml(html: string): {
  dosyaIdRaw?: string;
  dosyaId?: string;
  yargiTuru?: string;
} {
  const idMatch = html.match(/var\s+dosyaId\s*=\s*'([^']+)'/);
  const dosyaIdRaw = idMatch?.[1];
  const dosyaId = dosyaIdRaw ? stripQuotes(dosyaIdRaw) : undefined;
  const ytMatch = html.match(/downloadDoc\([^)]*?,\s*'(\d+)'\s*\)/);
  const yargiTuru = ytMatch?.[1];
  return { dosyaIdRaw, dosyaId, yargiTuru };
}

export function parseTooltipMeta(
  titleAttr: string | undefined,
  label: string
): ParsedTooltipMeta {
  const cleanTitle = decodeHtmlEntities(titleAttr || '');
  const fields: Record<string, string> = {};

  cleanTitle
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/div>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .forEach((line) => {
      const idx = line.indexOf(':');
      if (idx > 0) {
        const key = line.slice(0, idx).trim().toLocaleLowerCase('tr-TR');
        const val = normalizeWhitespace(line.slice(idx + 1));
        if (val) {
          fields[key] = val;
        }
      }
    });

  const evrakNo = fields['birim evrak no'] || undefined;
  const rawTarih =
    fields['evrakın onaylandığı tarih'] ||
    fields['evrakin onaylandigi tarih'] ||
    fields['tarih'] ||
    (label.match(/\d{2}[./]\d{2}[./]\d{4}/) || [])[0] ||
    undefined;
  const tarih = rawTarih ? formatIsoDate(rawTarih) || rawTarih : undefined;
  const tur =
    fields['türü'] ||
    fields['turu'] ||
    normalizeWhitespace(label.replace(/\s*\d{2}[./]\d{2}[./]\d{4}\s*$/, '')) ||
    undefined;
  const gonderen =
    fields['gönderen yer/kişi'] ||
    fields['gonderen yer/kisi'] ||
    fields['gönderen'] ||
    undefined;

  const bits: string[] = [];
  if (evrakNo) bits.push(`Evrak No: ${evrakNo}`);
  if (gonderen) bits.push(gonderen);

  return {
    evrakNo,
    tarih,
    tur,
    gonderen,
    infoText: bits.length > 0 ? bits.join(' · ') : undefined,
  };
}

function isRecent20Folder(name: string): boolean {
  const lower = name.toLocaleLowerCase('tr-TR');
  return lower.includes('son 20') && lower.includes('evrak');
}

function buildDocumentNode(params: {
  evrakId: string;
  label: string;
  titleAttr?: string;
  parentEvrakId?: string;
  parentId?: string;
  folderPath: string[];
}): DocumentNode {
  const isAttachment = Boolean(params.parentEvrakId);
  const meta = parseTooltipMeta(params.titleAttr, params.label);
  const name = normalizeWhitespace(params.label) || `Evrak_${params.evrakId}`;
  const evrakTuru =
    params.folderPath[params.folderPath.length - 1] ||
    meta.tur ||
    'Genel';

  return {
    id: `${params.evrakId}:${params.folderPath.join('/')}:${name}`,
    evrakId: params.evrakId,
    parentId: params.parentId,
    parentEvrakId: params.parentEvrakId,
    name,
    evrakTuru,
    tarih: meta.tarih,
    evrakNo: meta.evrakNo,
    gonderen: meta.gonderen,
    tooltipInfo: meta.infoText,
    isFolder: false,
    isAttachment,
    folderPath: [...params.folderPath],
    children: [],
  };
}

function parseWithDomParser(html: string): ParsedTreePage {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const browser = doc.querySelector('#browser') ?? doc.querySelector('ul.filetree, ul.treeview');
  if (!browser) {
    return {
      caseName: '',
      pageTotal: parsePageTotal(html),
      nodes: [],
      flatDocuments: [],
    };
  }

  const rootFolder = browser.querySelector(':scope > li > span.folder');
  const caseName = rootFolder ? normalizeWhitespace(rootFolder.textContent || '') : '';
  const flatDocuments: DocumentNode[] = [];

  const walkList = (
    ul: Element,
    currentFolderPath: string[],
    parentDocId?: string,
    parentEvrakId?: string
  ): DocumentNode[] => {
    const result: DocumentNode[] = [];
    const items = Array.from(ul.children).filter((el) => el.tagName === 'LI');

    for (let idx = 0; idx < items.length; idx++) {
      const li = items[idx];
      const folderSpan = li.querySelector(':scope > span.folder, :scope > .folder');
      const fileSpan = li.querySelector(':scope > span.file[evrak_id], :scope > span[evrak_id]');
      const childUl = li.querySelector(':scope > ul');

      if (folderSpan && !fileSpan) {
        const folderName = normalizeWhitespace(folderSpan.textContent || '') || 'Klasör';
        const nextPath = [...currentFolderPath, folderName];
        const folderId = `folder:${nextPath.join('/')}:${idx}`;
        const children = childUl ? walkList(childUl, nextPath, folderId, undefined) : [];
        result.push({
          id: folderId,
          evrakId: '',
          parentId: parentDocId,
          name: folderName,
          evrakTuru: folderName,
          isFolder: true,
          isAttachment: false,
          folderPath: nextPath,
          children,
        });
        continue;
      }

      if (fileSpan) {
        const evrakId = stripQuotes(fileSpan.getAttribute('evrak_id') || '');
        if (!evrakId) continue;
        const label = normalizeWhitespace(fileSpan.textContent || '');
        const titleAttr =
          fileSpan.getAttribute('title') ||
          fileSpan.getAttribute('data-original-title') ||
          undefined;
        const anaEvrakIdRaw = fileSpan.getAttribute('ana_evrak_id');
        const effectiveParentEvrakId = anaEvrakIdRaw
          ? stripQuotes(anaEvrakIdRaw)
          : parentEvrakId;

        const node = buildDocumentNode({
          evrakId,
          label,
          titleAttr,
          parentId: parentDocId,
          parentEvrakId: effectiveParentEvrakId,
          folderPath: currentFolderPath,
        });

        flatDocuments.push(node);

        if (childUl) {
          const attachPath = [...currentFolderPath, `${node.name}_Ekler`];
          node.children = walkList(childUl, attachPath, node.id, evrakId);
        }

        result.push(node);
      } else if (childUl) {
        result.push(...walkList(childUl, currentFolderPath, parentDocId, parentEvrakId));
      }
    }

    return result;
  };

  const nodes = walkList(browser, []);
  return {
    caseName,
    pageTotal: parsePageTotal(html),
    nodes,
    flatDocuments,
  };
}

// Node / Service Worker ortamı için hafif saf TS HTML ağaç ayrıştırıcı fallback
interface LiteElement {
  tag: string;
  attrs: Record<string, string>;
  children: LiteElement[];
  text: string;
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([A-Za-z_:@][A-Za-z0-9_.:@-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(raw)) !== null) {
    const name = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[name] = decodeHtmlEntities(val);
  }
  return attrs;
}

function hasClass(el: LiteElement, className: string): boolean {
  const cls = el.attrs['class'] || '';
  return cls.split(/\s+/).includes(className);
}

function extractBrowserFragment(html: string): string {
  const marker = html.match(/<ul\b[^>]*\b(?:id\s*=\s*["']browser["']|class\s*=\s*["'][^"']*(?:filetree|treeview)[^"']*["'])[^>]*>/i);
  if (!marker || marker.index === undefined) return '';
  return html.slice(marker.index);
}

function parseLiteTree(html: string): LiteElement | null {
  const startFragment = extractBrowserFragment(html);
  if (!startFragment) return null;

  const tokenRegex = /<!--[\s\S]*?-->|<\/?([A-Za-z][A-Za-z0-9]*)\b([^>]*)>|([^<]+)/g;
  const stack: LiteElement[] = [];
  let root: LiteElement | null = null;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(startFragment)) !== null) {
    const full = match[0];
    if (full.startsWith('<!--')) continue;

    if (match[3] !== undefined) {
      if (stack.length > 0) {
        stack[stack.length - 1].text += decodeHtmlEntities(match[3]);
      }
      continue;
    }

    const isClosing = full.startsWith('</');
    const tag = match[1].toLowerCase();
    const rawAttrs = match[2] || '';

    if (tag === 'script' || tag === 'style') continue;

    if (isClosing) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tag) {
          stack.splice(i);
          break;
        }
      }
      if (root && stack.length === 0) break;
      continue;
    }

    if (tag === 'br' || tag === 'hr' || tag === 'img' || tag === 'input') {
      continue;
    }

    const el: LiteElement = {
      tag,
      attrs: parseAttributes(rawAttrs),
      children: [],
      text: '',
    };

    if (!root && tag === 'ul') {
      root = el;
      stack.push(el);
    } else if (stack.length > 0) {
      stack[stack.length - 1].children.push(el);
      if (!rawAttrs.trim().endsWith('/')) {
        stack.push(el);
      }
    }
  }

  return root;
}

function collectText(el: LiteElement): string {
  return normalizeWhitespace(el.text + ' ' + el.children.map(collectText).join(' '));
}

function parseWithLiteParser(html: string): ParsedTreePage {
  const root = parseLiteTree(html);
  if (!root) {
    return {
      caseName: '',
      pageTotal: parsePageTotal(html),
      nodes: [],
      flatDocuments: [],
    };
  }

  const firstLi = root.children.find((c) => c.tag === 'li');
  const firstFolder = firstLi?.children.find((c) => c.tag === 'span' && hasClass(c, 'folder'));
  const caseName = firstFolder ? collectText(firstFolder) : '';
  const flatDocuments: DocumentNode[] = [];

  const walkUl = (
    ul: LiteElement,
    currentFolderPath: string[],
    parentDocId?: string,
    parentEvrakId?: string
  ): DocumentNode[] => {
    const result: DocumentNode[] = [];
    const items = ul.children.filter((c) => c.tag === 'li');

    for (let idx = 0; idx < items.length; idx++) {
      const li = items[idx];
      const folderSpan = li.children.find((c) => c.tag === 'span' && hasClass(c, 'folder'));
      const fileSpan = li.children.find((c) => c.tag === 'span' && Boolean(c.attrs['evrak_id']));
      const childUl = li.children.find((c) => c.tag === 'ul');

      if (folderSpan && !fileSpan) {
        const folderName = collectText(folderSpan) || 'Klasör';
        const nextPath = [...currentFolderPath, folderName];
        const folderId = `folder:${nextPath.join('/')}:${idx}`;
        const children = childUl ? walkUl(childUl, nextPath, folderId, undefined) : [];
        result.push({
          id: folderId,
          evrakId: '',
          parentId: parentDocId,
          name: folderName,
          evrakTuru: folderName,
          isFolder: true,
          isAttachment: false,
          folderPath: nextPath,
          children,
        });
        continue;
      }

      if (fileSpan) {
        const evrakId = stripQuotes(fileSpan.attrs['evrak_id'] || '');
        if (!evrakId) continue;
        const label = collectText(fileSpan);
        const titleAttr =
          fileSpan.attrs['title'] || fileSpan.attrs['data-original-title'] || undefined;
        const anaEvrakIdRaw = fileSpan.attrs['ana_evrak_id'];
        const effectiveParentEvrakId = anaEvrakIdRaw
          ? stripQuotes(anaEvrakIdRaw)
          : parentEvrakId;

        const node = buildDocumentNode({
          evrakId,
          label,
          titleAttr,
          parentId: parentDocId,
          parentEvrakId: effectiveParentEvrakId,
          folderPath: currentFolderPath,
        });

        flatDocuments.push(node);

        if (childUl) {
          const attachPath = [...currentFolderPath, `${node.name}_Ekler`];
          node.children = walkUl(childUl, attachPath, node.id, evrakId);
        }

        result.push(node);
      } else if (childUl) {
        result.push(...walkUl(childUl, currentFolderPath, parentDocId, parentEvrakId));
      }
    }

    return result;
  };

  const nodes = walkUl(root, []);
  return {
    caseName,
    pageTotal: parsePageTotal(html),
    nodes,
    flatDocuments,
  };
}

export function parseDocumentTreeHtml(html: string): ParsedTreePage {
  if (typeof DOMParser !== 'undefined') {
    return parseWithDomParser(html);
  }
  return parseWithLiteParser(html);
}

/**
 * Çok sayfalı ağaç yanıtlarından gelen evrakları tekilleştirir.
 * UYAP'taki "Dosyaya Eklenen Son 20 Evrak" klasörü, "Tüm Evraklar" içindeki son 20
 * evrakın sanal kısayoludur ve UYAP bu kısayollara farklı şifreli `evrak_id` verebilir.
 * Gerçek klasörlerde (`nonRecentDocs`) en az 1 belge varsa sanal "Son 20 Evrak"
 * klasörünün tamamı (ekleri dahil) elenir; hiç gerçek klasör yoksa yedek olarak korunur.
 */
export function mergeAndDeduplicatePages(pages: ParsedTreePage[]): {
  caseName: string;
  documents: DocumentNode[];
  tree: DocumentNode[];
} {
  let caseName = '';
  const nonRecentDocs: DocumentNode[] = [];
  const recentDocs: DocumentNode[] = [];
  const seenNonRecentIds = new Set<string>();
  const seenRecentIds = new Set<string>();

  for (const page of pages) {
    if (!caseName && page.caseName) {
      caseName = page.caseName;
    }
    for (const doc of page.flatDocuments) {
      const isRecent = doc.folderPath.some(isRecent20Folder);
      if (isRecent) {
        if (!seenRecentIds.has(doc.evrakId)) {
          seenRecentIds.add(doc.evrakId);
          recentDocs.push(doc);
        }
      } else if (!seenNonRecentIds.has(doc.evrakId)) {
        seenNonRecentIds.add(doc.evrakId);
        nonRecentDocs.push(doc);
      }
    }
  }

  const documents: DocumentNode[] =
    nonRecentDocs.length > 0 ? [...nonRecentDocs] : [...recentDocs];

  // Tekilleştirilmiş belgelerden temiz hiyerarşik klasör ağacı oluştur
  const rootNodes: DocumentNode[] = [];
  const folderMap = new Map<string, DocumentNode>();

  for (const doc of documents) {
    const pathSegments = doc.folderPath.length > 0 ? doc.folderPath : ['Genel'];
    let parentChildren = rootNodes;
    let currentKey = '';

    for (let i = 0; i < pathSegments.length; i++) {
      const seg = pathSegments[i];
      currentKey = currentKey ? `${currentKey}/${seg}` : seg;
      let folderNode = folderMap.get(currentKey);
      if (!folderNode) {
        folderNode = {
          id: `folder:${currentKey}`,
          evrakId: '',
          name: seg,
          evrakTuru: seg,
          isFolder: true,
          isAttachment: false,
          folderPath: pathSegments.slice(0, i + 1),
          children: [],
        };
        folderMap.set(currentKey, folderNode);
        parentChildren.push(folderNode);
      }
      parentChildren = folderNode.children;
    }

    parentChildren.push({ ...doc, children: [] });
  }

  return { caseName, documents, tree: rootNodes };
}
