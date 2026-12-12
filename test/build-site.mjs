// Builds the site in a throwaway copy of the repo, so a test can add the
// fixture city to src/data/cities.ts without touching the working tree.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// A fifth city, written the way a person would add one: a single new line.
// It is live with a www href and a path, so it also proves the CTA is derived
// from href.
export const FIXTURE_LINE =
  "  { name: 'Coeur d’Alene', state: 'ID', status: 'live', href: 'https://www.cdawire.example/news', tagline: 'Fixture city.' },";

/** Returns cities.ts source with `line` added as the last entry of the cities array. */
export function addCityLine(source, line) {
  const start = source.indexOf('export const cities');
  const close = start === -1 ? -1 : source.indexOf('\n];', start);
  if (close === -1) throw new Error('cities array not found in src/data/cities.ts');
  return source.slice(0, close + 1) + line + '\n' + source.slice(close + 1);
}

/**
 * Builds a copy of the site. With `cityLine`, that line is added to
 * src/data/cities.ts first and nothing else is edited.
 * Returns { dist, html, cleanup }. The temp copy is removed if the build fails.
 */
export function buildSite({ cityLine } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'wirelocal-build-'));
  const cleanup = () => rmSync(dir, { recursive: true, force: true });
  try {
    for (const entry of ['src', 'public', 'astro.config.mjs', 'package.json', 'tsconfig.json']) {
      cpSync(path.join(root, entry), path.join(dir, entry), { recursive: true });
    }
    symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'dir');

    if (cityLine) {
      const file = path.join(dir, 'src/data/cities.ts');
      const before = readFileSync(file, 'utf8');
      const after = addCityLine(before, cityLine);
      if (after.split('\n').length !== before.split('\n').length + 1) {
        throw new Error('fixture edit was not exactly one line');
      }
      writeFileSync(file, after);
    }

    execFileSync(path.join(root, 'node_modules/.bin/astro'), ['build'], { cwd: dir, stdio: 'pipe' });
    const dist = path.join(dir, 'dist');
    return { dist, html: readFileSync(path.join(dist, 'index.html'), 'utf8'), cleanup };
  } catch (err) {
    cleanup();
    throw err;
  }
}
