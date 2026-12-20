import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import * as UTIFRaw from 'utif';

const UTIF: typeof UTIFRaw =
  (UTIFRaw as unknown as { default?: typeof UTIFRaw }).default ?? UTIFRaw;
import { describe, expect, it } from 'vitest';
import { FONT_FILES, type FontBundle } from '../src/converters/fontLoader';
import { convertTiffToPdfWithMeta } from '../src/converters/tiffToPdf';
import { convertUdfToPdf } from '../src/converters/udfToPdf';

const FONTS_DIR = path.resolve(process.cwd(), 'public', 'fonts');

function getFonts(): FontBundle {
  return {
    regular: new Uint8Array(fs.readFileSync(path.join(FONTS_DIR, FONT_FILES.regular))),
    bold: new Uint8Array(fs.readFileSync(path.join(FONTS_DIR, FONT_FILES.bold))),
    italic: new Uint8Array(fs.readFileSync(path.join(FONTS_DIR, FONT_FILES.italic))),
    boldItalic: new Uint8Array(fs.readFileSync(path.join(FONTS_DIR, FONT_FILES.boldItalic))),
  };
}

async function buildSampleUdf(withEsign: boolean): Promise<Uint8Array> {
    const parts = [
    'T.C. ANKARA 2. ASLİYE HUKUK MAHKEMESİ',
    'Türkçe karakterler: ğüşıöç ĞÜŞİÖÇ ✍e-imzalıdır',
    'Hücre A',
    'Hücre B',
    'Üstbilgi Metni',
    'Altbilgi Metni',
  ];
  let cursor = 0;
  const pos = parts.map((p) => {
    const start = cursor;
    cursor += p.length;
    return { start, len: p.length };
  });
  const fullText = parts.join('');
  const pngB64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<template format_id="1.8">
  <content><![CDATA[${fullText}]]></content>
  <properties>
    <pageFormat mediaSizeName="1" paperOrientation="1" leftMargin="50" rightMargin="50" topMargin="50" bottomMargin="50" headerFOffset="18" footerFOffset="18" />
  </properties>
  <styles>
    <style name="default" size="11" />
  </styles>
  <header>
    <paragraph Alignment="1"><content startOffset="${pos[4].start}" length="${pos[4].len}" size="9" /></paragraph>
  </header>
  <footer>
    <paragraph Alignment="2"><content startOffset="${pos[5].start}" length="${pos[5].len}" size="8" /></paragraph>
  </footer>
  <elements>
    <paragraph Alignment="1">
      <content startOffset="${pos[0].start}" length="${pos[0].len}" bold="true" size="13" />
    </paragraph>
    <paragraph Alignment="3" FirstLineIndent="15">
      <content startOffset="${pos[1].start}" length="${pos[1].len}" italic="true" underline="true" />
    </paragraph>
    <table columnCount="2" columnSpans="1,2">
      <row>
        <cell><paragraph><content startOffset="${pos[2].start}" length="${pos[2].len}" bold="true" /></paragraph></cell>
        <cell><paragraph><content startOffset="${pos[3].start}" length="${pos[3].len}" /></paragraph></cell>
      </row>
    </table>
    <paragraph Alignment="1">
      <image imageData="${pngB64}" width="24" height="24" />
    </paragraph>
  </elements>
</template>`;

  const zip = new JSZip();
  zip.file('content.xml', xml);
  if (withEsign) {
    zip.file('sign.sgn', new Uint8Array([0x30, 0x82, 0x01, 0x00]));
  }
  return zip.generateAsync({ type: 'uint8array' });
}

function buildTwoPageTiff(): Uint8Array {
  const solid = (w: number, h: number, r: number, g: number, b: number) => {
    const out = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      out[i * 4] = r;
      out[i * 4 + 1] = g;
      out[i * 4 + 2] = b;
      out[i * 4 + 3] = 255;
    }
    return out;
  };

  const p1 = solid(160, 80, 10, 80, 160); // yatay 2:1
  const p2 = solid(80, 160, 180, 60, 40); // dikey 1:2
  const p1Offset = 1024;
  const p2Offset = p1Offset + p1.length;

  const ifd1: UTIFRaw.IFD = {
    t256: [160],
    t257: [80],
    t258: [8, 8, 8, 8],
    t259: [1],
    t262: [2],
    t273: [p1Offset],
    t277: [4],
    t278: [80],
    t279: [p1.length],
    t282: [96],
    t283: [96],
    t296: [2],
    t338: [1],
  };

  const ifd2: UTIFRaw.IFD = {
    t256: [80],
    t257: [160],
    t258: [8, 8, 8, 8],
    t259: [1],
    t262: [2],
    t273: [p2Offset],
    t277: [4],
    t278: [160],
    t279: [p2.length],
    t282: [96],
    t283: [96],
    t296: [2],
    t338: [1],
  };

  const header = new Uint8Array(UTIF.encode([ifd1, ifd2]));
  const total = new Uint8Array(p2Offset + p2.length);
  total.set(header, 0);
  total.set(p1, p1Offset);
  total.set(p2, p2Offset);
  return total;
}

describe('converters', () => {
  it('converts Turkish UDF with styles, table, image, header/footer and sign.sgn into valid PDF', async () => {
    const fonts = getFonts();
    const udf = await buildSampleUdf(true);
    const result = await convertUdfToPdf(udf, { addEsignNote: true, fonts });

    expect(result.hasEsign).toBe(true);
    expect(result.pageCount).toBeGreaterThanOrEqual(1);
    expect(new TextDecoder().decode(result.pdfBytes.subarray(0, 5))).toBe('%PDF-');

    const loaded = await PDFDocument.load(result.pdfBytes);
    expect(loaded.getPageCount()).toBe(result.pageCount);
  });

  it('converts multi-page TIFF sequentially while preserving aspect ratios', async () => {
    const tiff = buildTwoPageTiff();
    const result = await convertTiffToPdfWithMeta(tiff);

    expect(result.pageCount).toBe(2);
    expect(new TextDecoder().decode(result.pdfBytes.subarray(0, 5))).toBe('%PDF-');

    const loaded = await PDFDocument.load(result.pdfBytes);
    expect(loaded.getPageCount()).toBe(2);

    const s1 = loaded.getPage(0).getSize();
    const s2 = loaded.getPage(1).getSize();
    expect(s1.width / s1.height).toBeCloseTo(2, 1);
    expect(s2.width / s2.height).toBeCloseTo(0.5, 1);
  });

  it('binds <data> fields, conditional labels, groups, HTML imza, and repeating table rows in template UDF', async () => {
    const fonts = getFonts();
    const parts = [
      'il_Ilce', // 0
      '\n', // 1
      'Tahsilat Fiş No', // 2
      ' ', // 3
      'Gizli Etiket', // 4
      ' ', // 5
      'makbuzNo', // 6
      '\n', // 7
      'bosAlan', // 8
      '\n', // 9
      'masrafToplami', // 10
      ' ', // 11
      'paraT', // 12
      '\n', // 13
      'imza', // 14
      '\n', // 15
      'Sıra', // 16
      'Tutar', // 17
      'sNo', // 18
      'tutar', // 19
    ];
    let cursor = 0;
    const pos = parts.map((p) => {
      const start = cursor;
      cursor += p.length;
      return { start, len: p.length };
    });
    const fullText = parts.join('');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<template format_id="1.8">
  <content><![CDATA[${fullText}]]></content>
  <properties><pageFormat mediaSizeName="1" paperOrientation="1" leftMargin="50" rightMargin="50" topMargin="50" bottomMargin="50" /></properties>
  <styles><style name="default" size="11" /></styles>
  <elements>
    <paragraph><field fieldName="il_Ilce" fieldType="1" startOffset="${pos[0].start}" length="${pos[0].len}" /></paragraph>
    <paragraph>
      <field fieldName="Tahsilat Fiş No" fieldType="2" startOffset="${pos[2].start}" length="${pos[2].len}" />
      <content startOffset="${pos[3].start}" length="${pos[3].len}" />
      <field fieldName="Gizli Etiket" fieldType="2" startOffset="${pos[4].start}" length="${pos[4].len}" />
      <content startOffset="${pos[5].start}" length="${pos[5].len}" />
      <field fieldName="makbuzNo" fieldType="1" startOffset="${pos[6].start}" length="${pos[6].len}" />
    </paragraph>
    <paragraph><field fieldName="bosAlan" fieldType="1" startOffset="${pos[8].start}" length="${pos[8].len}" /></paragraph>
    <paragraph>
      <field fieldName="masrafToplami" fieldType="1" fieldGroupName="masrafToplamiparaTGrp" startOffset="${pos[10].start}" length="${pos[10].len}" />
      <content startOffset="${pos[11].start}" length="${pos[11].len}" />
      <field fieldName="paraT" fieldType="1" fieldGroupName="masrafToplamiparaTGrp" startOffset="${pos[12].start}" length="${pos[12].len}" />
    </paragraph>
    <paragraph><field fieldName="imza" fieldType="1" startOffset="${pos[14].start}" length="${pos[14].len}" /></paragraph>
    <table tableName="Tablo1" columnCount="2" columnSpans="1,2">
      <row rowName="header1" rowType="headerRow">
        <cell><paragraph><content startOffset="${pos[16].start}" length="${pos[16].len}" bold="true" /></paragraph></cell>
        <cell><paragraph><content startOffset="${pos[17].start}" length="${pos[17].len}" bold="true" /></paragraph></cell>
      </row>
      <row rowName="row1" rowType="dataRow">
        <cell><paragraph><field fieldName="sNo" fieldType="1" startOffset="${pos[18].start}" length="${pos[18].len}" /></paragraph></cell>
        <cell><paragraph><field fieldName="tutar" fieldType="1" startOffset="${pos[19].start}" length="${pos[19].len}" /></paragraph></cell>
      </row>
    </table>
  </elements>
  <data>
    <il_Ilce>BURSA</il_Ilce>
    <TahsilatXoFişXoNo>true</TahsilatXoFişXoNo>
    <makbuzNo>3831</makbuzNo>
    <masrafToplamiparaTGrp><masrafToplami>350,00</masrafToplami><paraT>TL</paraT></masrafToplamiparaTGrp>
    <imza>&lt;table&gt;&lt;tr&gt;&lt;td&gt;Katip 309760&lt;/td&gt;&lt;/tr&gt;&lt;/table&gt;</imza>
    <TabloXb>
      <rowXb />
      <rowXb><sNo>1</sNo><tutar>100,00 TL</tutar></rowXb>
      <rowXb><sNo>2</sNo><tutar>250,00 TL</tutar></rowXb>
    </TabloXb>
  </data>
</template>`;

    const zip = new JSZip();
    zip.file('content.xml', xml);
    const udfBytes = await zip.generateAsync({ type: 'uint8array' });

    const out = await convertUdfToPdf(udfBytes, { addEsignNote: false, fonts });
    expect(new TextDecoder().decode(out.pdfBytes.subarray(0, 5))).toBe('%PDF-');
    const loaded = await PDFDocument.load(out.pdfBytes);
    expect(loaded.getPageCount()).toBe(1);
    expect(out.pdfBytes.length).toBeGreaterThan(2000);
  });

  it('fails gracefully on corrupted UDF and TIFF inputs', async () => {
    const fonts = getFonts();
    const garbage = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);

    await expect(
      convertUdfToPdf(garbage, { addEsignNote: true, fonts })
    ).rejects.toThrow();

    await expect(convertTiffToPdfWithMeta(garbage)).rejects.toThrow();
  });
});
