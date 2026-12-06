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

test('status-only 404 check would still accept stock nginx (regression guard)', () => {
  const stock = loadFixture('stock-nginx-404.http');
  const firstLine = stock.split(/\r?\n/, 1)[0] ?? '';
  assert.match(firstLine, /\b404\b/);
  assert.equal(isBranded404Response(stock), false);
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
  if (!fs.existsSync(built)) {
    return;
  }
  const html = fs.readFileSync(built, 'utf8');
  assert.match(html, new RegExp(BRANDED_404_MARKER.replace('.', '\\.')));
});

test('check-serving.sh pipes /nope through check-custom-404-response.mjs', () => {
  const script = fs.readFileSync(path.join(rootDir, 'scripts/check-serving.sh'), 'utf8');
  assert.match(script, /node scripts\/check-custom-404-response\.mjs/);
});