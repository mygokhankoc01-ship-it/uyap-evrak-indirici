import fs from 'node:fs';
import path from 'node:path';

export function copyReleaseLicenses(rootDir, distDir) {
  for (const name of ['LICENSE', 'NOTICE', 'PRIVACY.md']) {
    fs.copyFileSync(path.join(rootDir, name), path.join(distDir, name));
  }
  fs.cpSync(path.join(rootDir, 'licenses'), path.join(distDir, 'licenses'), { recursive: true });
  const lock = JSON.parse(fs.readFileSync(path.join(rootDir, 'package-lock.json'), 'utf8'));
  const target = path.join(distDir, 'licenses', 'npm');
  fs.mkdirSync(target, { recursive: true });
  const inventory = [];
  for (const [relative, entry] of Object.entries(lock.packages)) {
    if (!relative || entry.dev) continue;
    const installed = path.join(rootDir, relative);
    if (!fs.existsSync(installed) && entry.optional) continue;
    const meta = JSON.parse(fs.readFileSync(path.join(installed, 'package.json'), 'utf8'));
    const dir = path.join(target, relative.replaceAll('/', '__'));
    fs.mkdirSync(dir, { recursive: true });
    const names = fs.readdirSync(installed, { withFileTypes: true })
      .filter((file) => file.isFile() && /^(licen[cs]e|copying|notice|copyright)/i.test(file.name))
      .map((file) => file.name);
    if (!names.length && meta.name === 'isarray' && meta.version === '1.0.0') {
      // Exact version notice copied from the upstream README.
      const name = 'isarray-1.0.0-MIT.txt';
      fs.copyFileSync(path.join(rootDir, 'licenses', name), path.join(dir, name));
      inventory.push(`${meta.name}@${meta.version}: MIT — ${name} (upstream v1.0.0 README)`);
    } else if (!names.length) {
      // Flag missing notices for review; do not publish a release until resolved.
      inventory.push(`${meta.name}@${meta.version}: ${entry.license || 'UNKNOWN'} [LICENSE TEXT MISSING]`);
    } else {
      for (const name of names) fs.copyFileSync(path.join(installed, name), path.join(dir, name));
      inventory.push(`${meta.name}@${meta.version}: ${entry.license || 'UNKNOWN'} — ${names.join(', ')}`);
    }
  }
  fs.writeFileSync(path.join(target, 'inventory.txt'), inventory.join('\n') + '\n');
  const missing = inventory.filter((line) => line.includes('[LICENSE TEXT MISSING]'));
  if (missing.length) console.warn('Review missing dependency license texts before distributing:', missing.join('; '));
}
