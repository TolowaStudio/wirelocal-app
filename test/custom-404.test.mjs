import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  BRANDED_404_MARKER,
  isBranded404Response,
  isVacuousLegacy404Response,
} from '../scripts/lib/custom-404-response.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturesDir = path.join(rootDir, 'test/fixtures');

function loadFixture(name) {
  return fs.readFileSync(path.join(fixturesDir, name), 'utf8');
}

test('stock nginx 404 passes the old vacuous predicate but fails the branded check', () => {
  const stock = loadFixture('stock-nginx-404.http');
  assert.equal(isVacuousLegacy404Response(stock), true);
  assert.equal(isBranded404Response(stock), false);
});

test('branded 404 fixture passes the shared predicate', () => {
  const branded = loadFixture('branded-404.http');
  assert.equal(isBranded404Response(branded), true);
  assert.equal(isVacuousLegacy404Response(branded), true);
});

test('curl -si style responses ignore nginx in headers when the body is branded', () => {
  const branded = loadFixture('branded-404.http');
  const withServerHeader = branded.replace(
    'HTTP/1.1 404 Not Found',
    'HTTP/1.1 404 Not Found\r\nServer: nginx/1.27.0',
  );
  assert.equal(isBranded404Response(withServerHeader), true);
});

test('check-custom-404-response.mjs exits non-zero on stock nginx fixture', () => {
  const stock = loadFixture('stock-nginx-404.http');
  assert.throws(
    () => execFileSync('node', ['scripts/check-custom-404-response.mjs'], { input: stock, cwd: rootDir }),
    { status: 1 },
  );
});

test('check-custom-404-response.mjs exits zero on branded fixture', () => {
  const branded = loadFixture('branded-404.http');
  execFileSync('node', ['scripts/check-custom-404-response.mjs'], { input: branded, cwd: rootDir });
});

test('built dist/404.html contains the branded marker when present', () => {
  const built = path.join(rootDir, 'dist/404.html');
  assert.ok(fs.existsSync(built), 'dist/404.html missing (npm test should build first)');
  const html = fs.readFileSync(built, 'utf8');
  assert.ok(html.includes(BRANDED_404_MARKER));
});

test('CI container smoke pipes /nope through check-custom-404-response.mjs', () => {
  const workflow = fs.readFileSync(path.join(rootDir, '.github/workflows/ci.yml'), 'utf8');
  assert.match(workflow, /node scripts\/check-custom-404-response\.mjs/);
});
