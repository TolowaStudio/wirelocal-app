import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('nginx serves legal paths and custom 404 without port-bearing absolute redirects', () => {
  const conf = fs.readFileSync(path.join(rootDir, 'nginx.conf'), 'utf8');

  assert.match(conf, /\babsolute_redirect\s+off\s*;/);
  assert.match(conf, /\bport_in_redirect\s+off\s*;/);
  assert.match(conf, /try_files\s+\$uri\s+\$uri\/index\.html\s+\$uri\.html\s+=404\s*;/);
  assert.match(conf, /error_page\s+404\s+=404\s+\/404\.html\s*;/);
});

test('static build includes a branded 404 page', () => {
  const pagePath = path.join(rootDir, 'src/pages/404.astro');
  const footerPath = path.join(rootDir, 'src/components/Footer.astro');

  const notFound = fs.readFileSync(pagePath, 'utf8');
  assert.match(notFound, /This page is not on the wire/);

  const footer = fs.readFileSync(footerPath, 'utf8');
  assert.match(footer, /href="\/#cities"/);
  assert.match(footer, /href="\/#features"/);
  assert.match(footer, /href="\/privacy"/);
  assert.match(footer, /href="\/terms"/);
});

test('legal source pages include required headings', () => {
  const privacy = fs.readFileSync(path.join(rootDir, 'src/pages/privacy.astro'), 'utf8');
  const terms = fs.readFileSync(path.join(rootDir, 'src/pages/terms.astro'), 'utf8');

  assert.match(privacy, /<h1>Privacy Policy<\/h1>/);
  assert.match(terms, /<h1>Terms of Service<\/h1>/);
});

test('homepage sections expose footer anchor targets', () => {
  const index = fs.readFileSync(path.join(rootDir, 'src/pages/index.astro'), 'utf8');
  const featureGrid = fs.readFileSync(path.join(rootDir, 'src/components/FeatureGrid.astro'), 'utf8');
  const cityRoster = fs.readFileSync(path.join(rootDir, 'src/components/CityRoster.astro'), 'utf8');

  assert.match(index, /<FeatureGrid\s+id="features"/);
  assert.match(index, /<CityRoster\s+id="cities"/);
  assert.match(featureGrid, /<section[^>]*\sid=\{id\}/);
  assert.match(cityRoster, /<section[^>]*\sid=\{id\}/);
});