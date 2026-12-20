import { describe, expect, it } from 'vitest';
import {
  mergeAndDeduplicatePages,
  parseDocumentTreeHtml,
  parseDosyaMetaFromHtml,
  parsePageTotal,
} from '../src/services/uyapTreeParser';

const PAGE_1_HTML = `
<script>
  var pageTotal = 2;
  var dosyaId = '"12345"';
  downloadDoc('1', '0');
</script>
<ul id="browser" class="filetree">
  <li>
    <span class="folder">İstanbul 1. Ağır Ceza 2026/100</span>
    <ul>
      <li>
        <span class="folder">Son 20 Evrak</span>
        <ul>
          <li>
            <span class="file" evrak_id="EV-1" title="Birim Evrak No: 101&lt;br/&gt;Evrakın Onaylandığı Tarih: 15/10/2026&lt;br/&gt;Türü: Tensip Zaptı">Tensip Zaptı 15/10/2026</span>
          </li>
        </ul>
      </li>
      <li>
        <span class="folder">Ara Kararlar</span>
        <ul>
          <li>
            <span class="file" evrak_id="EV-1" title="Birim Evrak No: 101&lt;br/&gt;Evrakın Onaylandığı Tarih: 15/10/2026&lt;br/&gt;Türü: Tensip Zaptı&lt;br/&gt;Gönderen Yer/Kişi: Mahkeme">Tensip Zaptı 15/10/2026</span>
            <ul>
              <li>
                <span class="file" evrak_id="EV-1-EK" ana_evrak_id="EV-1">Ek 1</span>
              </li>
            </ul>
          </li>
        </ul>
      </li>
    </ul>
  </li>
</ul>
`;

const PAGE_2_HTML = `
<ul id="browser" class="filetree">
  <li>
    <span class="folder">İstanbul 1. Ağır Ceza 2026/100</span>
    <ul>
      <li>
        <span class="folder">Dilekçeler</span>
        <ul>
          <li>
            <span class="file" evrak_id="EV-2" title="Birim Evrak No: 202&lt;br/&gt;Evrakın Onaylandığı Tarih: 20/10/2026">Savunma Dilekçesi 20/10/2026</span>
          </li>
        </ul>
      </li>
    </ul>
  </li>
</ul>
`;

describe('uyapTreeParser', () => {
  it('extracts pageTotal and dosya metadata preserving yargiTuru=0', () => {
    expect(parsePageTotal(PAGE_1_HTML)).toBe(2);
    const meta = parseDosyaMetaFromHtml(PAGE_1_HTML);
    expect(meta.dosyaIdRaw).toBe('"12345"');
    expect(meta.dosyaId).toBe('12345');
    expect(meta.yargiTuru).toBe('0');
  });

  it('parses multi-page trees and deduplicates "Son 20 Evrak" in favor of real category folder', () => {
    const p1 = parseDocumentTreeHtml(PAGE_1_HTML);
    const p2 = parseDocumentTreeHtml(PAGE_2_HTML);
    const merged = mergeAndDeduplicatePages([p1, p2]);

    expect(merged.caseName).toBe('İstanbul 1. Ağır Ceza 2026/100');
    expect(merged.documents.map((d) => d.evrakId)).toEqual(['EV-1', 'EV-1-EK', 'EV-2']);

    const ev1 = merged.documents.find((d) => d.evrakId === 'EV-1')!;
    expect(ev1.folderPath.some((p) => p.includes('Ara Kararlar'))).toBe(true);
    expect(ev1.folderPath.some((p) => p.includes('Son 20'))).toBe(false);
    expect(ev1.tarih).toBe('2026-10-15');
    expect(ev1.evrakNo).toBe('101');
    expect(ev1.gonderen).toBe('Mahkeme');

    const ek = merged.documents.find((d) => d.evrakId === 'EV-1-EK')!;
    expect(ek.isAttachment).toBe(true);
    expect(ek.parentEvrakId).toBe('EV-1');
  });

  it('drops virtual "Dosyaya Eklenen Son 20 Evrak" (including dateless attachments) when real folders exist, while preserving two real same-day documents', () => {
    const html = `
      <ul id="browser" class="filetree">
        <li>
          <span class="folder">Bursa 5. Asliye Hukuk Mahkemesi 2026/464</span>
          <ul>
            <li>
              <span class="folder">Dosyaya Eklenen Son 20 Evrak</span>
              <ul>
                <li>
                  <span class="file" evrak_id="ENCRYPTED_RECENT_1">Ara Karar Evrakı 08/12/2026</span>
                  <ul>
                    <li><span class="file" evrak_id="ENCRYPTED_RECENT_EK" ana_evrak_id="ENCRYPTED_RECENT_1">Ek 1</span></li>
                  </ul>
                </li>
              </ul>
            </li>
            <li>
              <span class="folder">Tüm Evraklar</span>
              <ul>
                <li>
                  <span class="folder">Ara Karar Evrakı (2)</span>
                  <ul>
                    <li><span class="file" evrak_id="ENCRYPTED_REAL_A">Ara Karar Evrakı 08/12/2026</span></li>
                    <li><span class="file" evrak_id="ENCRYPTED_REAL_B">Ara Karar Evrakı 08/12/2026</span></li>
                  </ul>
                </li>
              </ul>
            </li>
          </ul>
        </li>
      </ul>
    `;

    const merged = mergeAndDeduplicatePages([parseDocumentTreeHtml(html)]);
    const ids = merged.documents.map((d) => d.evrakId);
    expect(ids).toEqual(['ENCRYPTED_REAL_A', 'ENCRYPTED_REAL_B']);
  });

  it('keeps "Dosyaya Eklenen Son 20 Evrak" as fallback when no real category folders exist', () => {
    const html = `
      <ul id="browser" class="filetree">
        <li>
          <span class="folder">Örnek Mahkeme 2026/1</span>
          <ul>
            <li>
              <span class="folder">Dosyaya Eklenen Son 20 Evrak</span>
              <ul>
                <li><span class="file" evrak_id="ONLY_RECENT_1">Tensip Zaptı 01/12/2026</span></li>
              </ul>
            </li>
          </ul>
        </li>
      </ul>
    `;

    const merged = mergeAndDeduplicatePages([parseDocumentTreeHtml(html)]);
    expect(merged.documents.map((d) => d.evrakId)).toEqual(['ONLY_RECENT_1']);
  });
});
