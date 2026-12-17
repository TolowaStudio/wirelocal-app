// Run from `npm test` after `check-dist.mjs`. Proves every shipped tree (src incl. .ts/.mdx/.cjs, public/, dist/) is scanned for the rejected vendor.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const vendor = 'cloud' + 'flare';
const probes = [
  'public/wl19-vendor-probe.txt',
  'src/wl19-vendor-probe.ts',
  'src/wl19-vendor-probe.tsx',
  'src/wl19-vendor-probe.mdx',
  'src/wl19-vendor-probe.cjs',
  'dist/wl19-vendor-probe.txt',
];

for (const rel of probes) {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, `// ${vendor} probe\n`);
  try {
    let out = '';
    try {
      execFileSync('node', ['scripts/check-dist.mjs'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      console.error(`check-dist must fail when the vendor name is in ${rel}`);
      process.exit(1);
    } catch (err) {
      out = `${err.stderr ?? ''}${err.stdout ?? ''}`;
      if (err.status !== 1 || !out.includes(rel.split('/').pop())) throw err;
    }
  } finally {
    if (existsSync(abs)) unlinkSync(abs);
  }
}
console.log('vendor probes passed');
