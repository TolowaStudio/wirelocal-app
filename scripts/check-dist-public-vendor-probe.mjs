// Run from `npm test` after `check-dist.mjs`. Proves public/ is scanned for the rejected vendor.
import { execFileSync } from 'node:child_process';
import { unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const probePath = join(root, 'public', 'wl19-vendor-probe.txt');
const vendor = `${'cloud' + 'flare'}`;

writeFileSync(probePath, `${vendor} probe\n`);
try {
  execFileSync('node', ['scripts/check-dist.mjs'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  console.error('check-dist must fail when the vendor name is under public/');
  process.exit(1);
} catch (err) {
  const stderr = err.stderr ?? '';
  if (err.status !== 1 || !stderr.includes('wl19-vendor-probe.txt')) throw err;
} finally {
  unlinkSync(probePath);
}
console.log('public/ vendor probe passed');