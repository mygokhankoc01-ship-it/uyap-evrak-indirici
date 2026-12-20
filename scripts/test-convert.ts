import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import * as UTIFRaw from 'utif';

const UTIF: typeof UTIFRaw =
  (UTIFRaw as unknown as { default?: typeof UTIFRaw }).default ?? UTIFRaw;
import { FONT_FILES, type FontBundle } from '../src/converters/fontLoader';
import { convertTiffToPdfWithMeta } from '../src/converters/tiffToPdf';
import { convertUdfToPdf } from '../src/converters/udfToPdf';

const FONTS_DIR = path.resolve(process.cwd(), 'public', 'fonts');

function loadNodeFonts(): FontBundle {
  return {
    regular: new Uint8Array(fs.readFileSync(path.join(FONTS_DIR, FONT_FILES.regular))),
    bold: new Uint8Array(fs.readFileSync(path.join(FONTS_DIR, FONT_FILES.bold))),
    italic: new Uint8Array(fs.readFileSync(path.join(FONTS_DIR, FONT_FILES.italic))),
    boldItalic: new Uint8Array(fs.readFileSync(path.join(FONTS_DIR, FONT_FILES.boldItalic))),
  };
}

function buildOffsetSpans(segments: Array<{ text: string; attrs?: string }>) {
  let fullText = '';
  const xmlParts: string[] = [];
  for (const seg of segments) {
    const startOffset = fullText.length;
    fullText += seg.text;
    const length = seg.text.length;
    xmlParts.push(
      `<content startOffset="${startOffset}" length="${length}"${seg.attrs ? ' ' + seg.attrs : ''} />`
    );
  }
  return { fullText, xmlParts };
}

async function createSyntheticUdf(): Promise<Uint8Array> {
  const s1 = 'T.C. İSTANBUL 1. ASLİYE HUKUK MAHKEMESİ';
  const s2 = 'Dosya No: 2026/1234 E. — Türkçe Karakter Testi: ğüşiöç ĞÜŞİÖÇ';
  const s3 = 'Bu satır ';
  const s4 = 'kalın';
  const s5 = ', ';
  const s6 = 'italik';
  const s7 = ' ve ';
  const s8 = 'altı çizili';
  const s9 = ' biçimlendirme içerir.';
  const c1 = 'Alan';
  const c2 = 'Açıklama';
  const c3 = 'Tarih';
  const c4 = '15/10/2026';
  const hdr = 'UYAP Örnek Üstbilgi — ĞÜŞİÖÇ';
  const ftr = 'Sayfa Altbilgisi · Yerel PDF Dönüştürücü';

  let cursor = 0;
  const push = (text: string) => {
    const start = cursor;
    cursor += text.length;
    return { start, len: text.length };
  };

  const p1 = push(s1);
  const p2 = push(s2);
  const p3a = push(s3);
  const p3b = push(s4);
  const p3c = push(s5);
  const p3d = push(s6);
  const p3e = push(s7);
  const p3f = push(s8);
  const p3g = push(s9);
  const tc1 = push(c1);
  const tc2 = push(c2);
  const tc3 = push(c3);
  const tc4 = push(c4);
  const hPos = push(hdr);
  const fPos = push(ftr);

  const fullText = s1 + s2 + s3 + s4 + s5 + s6 + s7 + s8 + s9 + c1 + c2 + c3 + c4 + hdr + ftr;

  // 1x1 PNG test görseli (koyu mavi piksel)
  const samplePngB64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<template format_id="1.8">
  <content><![CDATA[${fullText}]]></content>
  <properties>
    <pageFormat mediaSizeName="1" paperOrientation="1" leftMargin="56" rightMargin="56" topMargin="56" bottomMargin="56" headerFOffset="20" footerFOffset="20" />
  </properties>
  <styles>
    <style name="default" size="11" bold="false" italic="false" foreground="-16777216" />
  </styles>
  <header>
    <paragraph Alignment="1"><content startOffset="${hPos.start}" length="${hPos.len}" size="9" italic="true" /></paragraph>
  </header>
  <footer>
    <paragraph Alignment="2"><content startOffset="${fPos.start}" length="${fPos.len}" size="8" /></paragraph>
  </footer>
  <elements resolver="hvl-default">
    <paragraph Alignment="1" SpaceBelow="8">
      <content startOffset="${p1.start}" length="${p1.len}" bold="true" size="14" />
    </paragraph>
    <paragraph Alignment="0" SpaceBelow="6">
      <content startOffset="${p2.start}" length="${p2.len}" size="11" />
    </paragraph>
    <paragraph Alignment="3" FirstLineIndent="20" SpaceBelow="10">
      <content startOffset="${p3a.start}" length="${p3a.len}" />
      <content startOffset="${p3b.start}" length="${p3b.len}" bold="true" />
      <content startOffset="${p3c.start}" length="${p3c.len}" />
      <content startOffset="${p3d.start}" length="${p3d.len}" italic="true" />
      <content startOffset="${p3e.start}" length="${p3e.len}" />
      <content startOffset="${p3f.start}" length="${p3f.len}" underline="true" />
      <content startOffset="${p3g.start}" length="${p3g.len}" />
    </paragraph>
    <table columnCount="2" columnSpans="1,2">
      <row>
        <cell><paragraph><content startOffset="${tc1.start}" length="${tc1.len}" bold="true" /></paragraph></cell>
        <cell><paragraph><content startOffset="${tc2.start}" length="${tc2.len}" bold="true" /></paragraph></cell>
      </row>
      <row>
        <cell><paragraph><content startOffset="${tc3.start}" length="${tc3.len}" /></paragraph></cell>
        <cell><paragraph><content startOffset="${tc4.start}" length="${tc4.len}" /></paragraph></cell>
      </row>
    </table>
    <paragraph Alignment="1" SpaceAbove="8">
      <image imageData="${samplePngB64}" width="40" height="40" />
    </paragraph>
  </elements>
</template>`;

  const unused = buildOffsetSpans;
  void unused;

  const zip = new JSZip();
  zip.file('content.xml', xml);
  zip.file('sign.sgn', new Uint8Array([0x30, 0x82, 0x01, 0x00]));
  return zip.generateAsync({ type: 'uint8array' });
}

function createSyntheticMultiPageTiff(): Uint8Array {
  const mkRgba = (w: number, h: number, r: number, g: number, b: number) => {
    const out = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      out[i * 4] = r;
      out[i * 4 + 1] = g;
      out[i * 4 + 2] = b;
      out[i * 4 + 3] = 255;
    }
    return out;
  };

  const w1 = 200;
  const h1 = 100;
  const w2 = 120;
  const h2 = 240;
  const p1 = mkRgba(w1, h1, 25, 65, 130);
  const p2 = mkRgba(w2, h2, 180, 70, 50);

  const ifd1: UTIFRaw.IFD = {
    t256: [w1],
    t257: [h1],
    t258: [8, 8, 8, 8],
    t259: [1],
    t262: [2],
    t273: [1024],
    t277: [4],
    t278: [h1],
    t279: [p1.length],
    t282: [96],
    t283: [96],
    t296: [2],
    t338: [1],
  };

  const p2Offset = 1024 + p1.length;
  const ifd2: UTIFRaw.IFD = {
    t256: [w2],
    t257: [h2],
    t258: [8, 8, 8, 8],
    t259: [1],
    t262: [2],
    t273: [p2Offset],
    t277: [4],
    t278: [h2],
    t279: [p2.length],
    t282: [96],
    t283: [96],
    t296: [2],
    t338: [1],
  };

  const header = new Uint8Array(UTIF.encode([ifd1, ifd2]));
  const total = new Uint8Array(p2Offset + p2.length);
  total.set(header, 0);
  total.set(p1, 1024);
  total.set(p2, p2Offset);
  return total;
}

async function convertFile(filePath: string, fonts: FontBundle): Promise<void> {
  const ext = path.extname(filePath).toLowerCase();
  const input = new Uint8Array(fs.readFileSync(filePath));
  const started = Date.now();

  if (ext === '.udf') {
    const res = await convertUdfToPdf(input, { addEsignNote: true, fonts });
    const loaded = await PDFDocument.load(res.pdfBytes);
    const outPath = filePath.replace(/\.udf$/i, '.pdf');
    fs.writeFileSync(outPath, res.pdfBytes);
    console.log(
      `[UDF -> PDF] ${path.basename(filePath)} => ${path.basename(outPath)} | sayfa=${loaded.getPageCount()} | e-imza=${res.hasEsign} | boyut=${res.pdfBytes.length} B | ${Date.now() - started} ms`
    );
    return;
  }

  if (ext === '.tif' || ext === '.tiff') {
    const res = await convertTiffToPdfWithMeta(input);
    const loaded = await PDFDocument.load(res.pdfBytes);
    const outPath = filePath.replace(/\.tiff?$/i, '.pdf');
    fs.writeFileSync(outPath, res.pdfBytes);
    console.log(
      `[TIFF -> PDF] ${path.basename(filePath)} => ${path.basename(outPath)} | sayfa=${loaded.getPageCount()} | boyut=${res.pdfBytes.length} B | ${Date.now() - started} ms`
    );
    return;
  }

  console.log(`[ATLANDI] Desteklenmeyen uzantı: ${filePath}`);
}

async function main() {
  const fonts = loadNodeFonts();
  const targetArg = process.argv[2];

  if (targetArg) {
    const resolved = path.resolve(targetArg);
    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) {
      const files = fs
        .readdirSync(resolved)
        .filter((f) => /\.(udf|tiff?)$/i.test(f))
        .map((f) => path.join(resolved, f));
      for (const f of files) {
        await convertFile(f, fonts);
      }
      return;
    }
    await convertFile(resolved, fonts);
    return;
  }

  // Argüman verilmezse sentetik Türkçe UDF ve 2 sayfalı TIFF ile doğrulama yap
  console.log('Argüman verilmedi; sentetik Türkçe UDF ve 2 sayfalı TIFF test ediliyor...\n');

  const t0 = Date.now();
  const udfBytes = await createSyntheticUdf();
  const udfOut = await convertUdfToPdf(udfBytes, { addEsignNote: true, fonts });
  const udfDoc = await PDFDocument.load(udfOut.pdfBytes);
  console.log(
    `[SENTETİK UDF -> PDF] OK | sayfa=${udfDoc.getPageCount()} | e-imza=${udfOut.hasEsign} | boyut=${udfOut.pdfBytes.length} B | ${Date.now() - t0} ms`
  );

  const t1 = Date.now();
  const tiffBytes = createSyntheticMultiPageTiff();
  const tiffOut = await convertTiffToPdfWithMeta(tiffBytes);
  const tiffDoc = await PDFDocument.load(tiffOut.pdfBytes);
  const p1Size = tiffDoc.getPage(0).getSize();
  const p2Size = tiffDoc.getPage(1).getSize();
  console.log(
    `[SENTETİK TIFF -> PDF] OK | sayfa=${tiffDoc.getPageCount()} | s1=${Math.round(p1Size.width)}x${Math.round(p1Size.height)} | s2=${Math.round(p2Size.width)}x${Math.round(p2Size.height)} | boyut=${tiffOut.pdfBytes.length} B | ${Date.now() - t1} ms`
  );
}

main().catch((err) => {
  console.error('Dönüştürme testi başarısız:', err);
  process.exit(1);
});
