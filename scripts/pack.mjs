import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.resolve(rootDir, 'dist');
const releaseDir = path.resolve(rootDir, 'release');

function collectFiles(dir, baseDir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath, baseDir));
    } else {
      const relPath = path.relative(baseDir, fullPath).split(path.sep).join('/');
      results.push({ fullPath, relPath });
    }
  }
  return results;
}

async function packExtension() {
  if (!fs.existsSync(distDir)) {
    throw new Error('dist/ klasörü bulunamadı. Önce `npm run build` çalıştırın.');
  }

  const pkg = JSON.parse(
    fs.readFileSync(path.resolve(rootDir, 'package.json'), 'utf8')
  );
  const version = pkg.version || '0.1.0';
  const zipName = `uyap-evrak-indirici-v${version}.zip`;
  const zipPath = path.resolve(releaseDir, zipName);

  fs.mkdirSync(releaseDir, { recursive: true });

  const files = collectFiles(distDir, distDir);
  if (!files.some((f) => f.relPath === 'manifest.json')) {
    throw new Error('dist/manifest.json bulunamadı.');
  }

  const zip = new JSZip();
  for (const file of files) {
    zip.file(file.relPath, fs.readFileSync(file.fullPath), {
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
  }

  const zipBytes = await zip.generateAsync({ type: 'nodebuffer' });
  fs.writeFileSync(zipPath, zipBytes);

  // Kök dizinde manifest.json olduğunu doğrula
  const verify = await JSZip.loadAsync(fs.readFileSync(zipPath));
  if (!verify.file('manifest.json')) {
    throw new Error('Oluşturulan ZIP kökünde manifest.json doğrulanamadı!');
  }

  console.log(`\nHazır eklenti ZIP paketi oluşturuldu:`);
  console.log(`  - Dosya : release/${zipName}`);
  console.log(`  - İçerik: ${files.length} dosya (manifest.json kökte doğrulandı)`);
  console.log(`  - Boyut : ${(zipBytes.length / 1024 / 1024).toFixed(2)} MB`);
}

packExtension().catch((err) => {
  console.error('Paketleme hatası:', err);
  process.exit(1);
});
