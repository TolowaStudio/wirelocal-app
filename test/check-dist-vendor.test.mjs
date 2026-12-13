import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const probePath = path.join(rootDir, 'public', 'wl19-vendor-probe.txt');

test('check-dist scans public/ for the rejected edge vendor', () => {
  fs.writeFileSync(probePath, `${'cloud' + 'flare'} probe\n`);
  try {
    let stderr = '';
    assert.throws(
      () => {
        execFileSync('node', ['scripts/check-dist.mjs'], {
          cwd: rootDir,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      },
      (err) => {
        stderr = err.stderr ?? '';
        return err.status === 1 && stderr.includes('wl19-vendor-probe.txt');
      },
      'planting the vendor name under public/ must fail dist checks',
    );
  } finally {
    fs.unlinkSync(probePath);
  }
});