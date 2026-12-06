import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const CUSTOM_404_MARKER = 'Back to wirelocal.app';

test('404.astro exposes branded copy the serving check relies on', () => {
  const page = fs.readFileSync(path.join(rootDir, 'src/pages/404.astro'), 'utf8');
  assert.match(page, new RegExp(CUSTOM_404_MARKER.replace('.', '\\.')));
});

test('check-serving.sh asserts the branded 404 body, not nginx stock text', () => {
  const script = fs.readFileSync(path.join(rootDir, 'scripts/check-serving.sh'), 'utf8');
  assert.match(script, new RegExp(`grep -q '${CUSTOM_404_MARKER.replace('.', '\\.')}'`));
  assert.doesNotMatch(
    script,
    /grep -qi 'not found'/,
    'stock nginx 404 bodies also contain "not found"',
  );
});