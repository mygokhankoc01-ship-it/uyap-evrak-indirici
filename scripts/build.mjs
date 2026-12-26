import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { copyReleaseLicenses } from './collect-licenses.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.resolve(rootDir, 'dist');

async function buildExtension() {
  console.log('[1/4] Side Panel, Offscreen ve public varlıkları derleniyor...');
  await build({
    configFile: path.resolve(rootDir, 'vite.config.ts'),
  });

  console.log('[2/4] Background Service Worker derleniyor...');
  await build({
    configFile: false,
    root: rootDir,
    publicDir: false,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      target: 'es2022',
      lib: {
        entry: path.resolve(rootDir, 'src/background/serviceWorker.ts'),
        formats: ['es'],
        fileName: () => 'background.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  console.log('[3/4] Content Script (ISOLATED world) derleniyor...');
  await build({
    configFile: false,
    root: rootDir,
    publicDir: false,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      target: 'es2022',
      lib: {
        entry: path.resolve(rootDir, 'src/content/contentScript.ts'),
        name: 'UyapContentScript',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  console.log('[4/4] Page Interceptor (MAIN world) derleniyor...');
  await build({
    configFile: false,
    root: rootDir,
    publicDir: false,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      target: 'es2022',
      lib: {
        entry: path.resolve(rootDir, 'src/content/pageInterceptor.ts'),
        name: 'UyapPageInterceptor',
        formats: ['iife'],
        fileName: () => 'pageInterceptor.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  copyReleaseLicenses(rootDir, distDir);

  const requiredFiles = [
    'manifest.json',
    'LICENSE',
    'NOTICE',
    'fonts/OFL.txt',
    'licenses/npm/inventory.txt',
    'background.js',
    'content.js',
    'pageInterceptor.js',
    'sidepanel/index.html',
    'offscreen/index.html',
    'icons/icon16.png',
    'icons/icon32.png',
    'icons/icon48.png',
    'icons/icon128.png',
    'fonts/Tinos-Regular.ttf',
    'fonts/Tinos-Bold.ttf',
    'fonts/Tinos-Italic.ttf',
    'fonts/Tinos-BoldItalic.ttf',
  ];

  const missing = requiredFiles.filter(
    (file) => !fs.existsSync(path.resolve(distDir, file))
  );

  if (missing.length > 0) {
    throw new Error(`Eksik derleme çıktıları: ${missing.join(', ')}`);
  }

  console.log('\nDerleme başarıyla tamamlandı. Doğrulanan dosyalar:');
  for (const file of requiredFiles) {
    const stat = fs.statSync(path.resolve(distDir, file));
    console.log(`  - dist/${file} (${stat.size} bayt)`);
  }
}

buildExtension().catch((error) => {
  console.error('Derleme hatası:', error);
  process.exit(1);
});
