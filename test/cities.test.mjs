// CityRoster and StatStrip must both render exactly what src/data/cities.ts
// says, and adding a city must be a one-line change to that file.
// Importing the .ts data file directly needs Node 22.18+ (type stripping).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { cities, siteHost, statusLabel } from '../src/data/cities.ts';
import { FIXTURE_LINE, addCityLine, buildSite, root } from './build-site.mjs';
import { checkLayout, findChrome } from './layout.mjs';

const decode = (s) =>
  s
    .replace(/&rarr;/g, '→')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

const stripTags = (s) => decode(s.replace(/<[^>]*>/g, ' '));

/** Text of the first element whose class list starts with `className`, or null. */
function textOf(html, className) {
  const m = html.match(new RegExp(`class="${className}[" ][^>]*>([\\s\\S]*?)</`));
  return m ? stripTags(m[1]) : null;
}

/** The city cards CityRoster rendered, in page order. */
function rosterCards(html) {
  const start = html.indexOf('class="city-grid"');
  assert.notEqual(start, -1, 'no .city-grid on the page');
  return html
    .slice(start)
    .split(/(?=<div class="city-card )/)
    .slice(1)
    .map((card) => {
      const link = card.match(/<a class="city-link"[^>]*href="([^"]*)"/);
      const badge = card.match(/<span class="status-badge [^"]*"[^>]*>([\s\S]*?)<\/span>\s*<\/div>/);
      return {
        status: card.match(/^<div class="city-card city-card--(\w+)"/)?.[1],
        name: textOf(card, 'city-name'),
        state: textOf(card, 'city-state'),
        badge: badge ? stripTags(badge[1]) : null,
        tagline: textOf(card, 'city-tagline'),
        href: link ? decode(link[1]) : null,
        cta: textOf(card, 'city-cta'),
      };
    });
}

/** The entries StatStrip rendered, in page order. */
function stripStats(html) {
  const start = html.indexOf('class="stat-strip-inner"');
  assert.notEqual(start, -1, 'no .stat-strip-inner on the page');
  const inner = html.slice(start, html.indexOf('</div>', start));
  return [...inner.matchAll(/class="stat"[^>]*>([^<]*)</g)].map((m) => decode(m[1]));
}

function expectedCard(city) {
  return {
    status: city.status,
    name: city.name,
    state: city.state,
    badge: statusLabel[city.status],
    tagline: city.tagline,
    href: city.href,
    cta: city.status === 'live' ? `Visit ${siteHost(city.href)} →` : null,
  };
}

const stripEntry = (city) => `${city.name} · ${statusLabel[city.status]}`;
const FIXED_STATS = ['Community-powered', '24 / 7'];

const FIXTURE = {
  status: 'live',
  name: 'Coeur d’Alene',
  state: 'ID',
  badge: 'Live',
  tagline: 'Fixture city.',
  href: 'https://www.cdawire.example/news',
  cta: 'Visit cdawire.example →',
};

describe('src/data/cities.ts', () => {
  test('every city is complete and well formed', () => {
    assert.ok(cities.length > 0);
    const names = cities.map((c) => c.name);
    assert.equal(new Set(names).size, names.length, `duplicate city name in ${names}`);
    for (const c of cities) {
      assert.ok(c.name.trim(), 'name is empty');
      assert.match(c.state, /^[A-Z]{2}$/, `${c.name}: state must be a two-letter code`);
      assert.ok(c.tagline.trim(), `${c.name}: tagline is empty`);
      assert.ok(Object.hasOwn(statusLabel, c.status), `${c.name}: unknown status ${c.status}`);
      // astro build does not type-check, so the "live needs href" rule is checked here too.
      if (c.status === 'live') assert.ok(c.href, `${c.name}: a live city needs an href`);
      if (c.href) assert.equal(new URL(c.href).protocol, 'https:', `${c.name}: href must be https`);
    }
  });

  test('includes the four launch cities, Tri-Cities among them', () => {
    assert.deepEqual(
      cities.map((c) => c.name),
      ['Spokane', 'Boise', 'Tacoma', 'Tri-Cities'],
    );
  });

  test('siteHost strips the scheme, www and path', () => {
    assert.equal(siteHost('https://spokanewire.com'), 'spokanewire.com');
    assert.equal(siteHost('https://www.boisewire.com/news?x=1'), 'boisewire.com');
    assert.equal(siteHost('https://news.tacomawire.com/'), 'news.tacomawire.com');
    assert.throws(() => siteHost('not a url'));
  });

  test('the fixture is a one-line addition to the cities array', () => {
    const source = readFileSync(path.join(root, 'src/data/cities.ts'), 'utf8');
    const added = addCityLine(source, FIXTURE_LINE);
    assert.equal(added.split('\n').length, source.split('\n').length + 1);
    assert.throws(() => addCityLine('export const other = [];', FIXTURE_LINE), /cities array not found/);
  });
});

describe('neither component hard-codes the city list', () => {
  for (const file of ['CityRoster.astro', 'StatStrip.astro']) {
    test(file, () => {
      const source = readFileSync(path.join(root, 'src/components', file), 'utf8');
      assert.match(source, /from '\.\.\/data\/cities'/, `${file} must read src/data/cities.ts`);
      for (const c of cities) {
        assert.ok(!source.toLowerCase().includes(c.name.toLowerCase()), `${file} hard-codes ${c.name}`);
        if (c.href) assert.ok(!source.includes(siteHost(c.href)), `${file} hard-codes ${siteHost(c.href)}`);
      }
    });
  }

  test('the city grid auto-fits instead of fixing a column count', () => {
    const source = readFileSync(path.join(root, 'src/components/CityRoster.astro'), 'utf8');
    assert.match(source, /grid-template-columns:\s*repeat\(auto-fit,/);
    assert.doesNotMatch(source, /grid-template-columns:\s*(repeat\(\d+,|1fr\s*;)/);
  });
});

// Chrome is required in CI, so the layout checks cannot silently skip there.
const chrome = findChrome();
if (!chrome && process.env.CI) throw new Error('No Chrome found for the layout checks. Set CHROME=/path/to/chrome.');
const layoutSkip = chrome ? false : 'no Chrome found (set CHROME=/path/to/chrome); required in CI';
const WIDTHS = [320, 360, 414, 768, 960, 1024, 1280];

/** Fails with every layout problem found at every width. */
function assertNoLayoutProblems(t, { fontWarning, results }) {
  if (fontWarning) t.diagnostic(`WARNING ${fontWarning}; text measured in a fallback font`);
  const problems = results.flatMap((r) => r.problems.map((p) => `${r.width}px: ${p}`));
  assert.deepEqual(problems, []);
  for (const r of results) t.diagnostic(`${r.width}px: ${r.cards} city cards in ${r.columns} column(s); fonts ${r.fonts.join(', ')}`);
}

describe('the built home page', () => {
  let site;
  before(() => {
    site = buildSite();
  });
  after(() => site?.cleanup());

  test('CityRoster renders every city from the data file, in order', () => {
    assert.deepEqual(rosterCards(site.html), cities.map(expectedCard));
  });

  test('the live-city CTA comes from its href', () => {
    const spokane = rosterCards(site.html).find((c) => c.name === 'Spokane');
    assert.equal(spokane.cta, 'Visit spokanewire.com →');
    assert.equal(spokane.href, 'https://spokanewire.com');
  });

  test('StatStrip lists every city from the data file, Tri-Cities included', () => {
    const stats = stripStats(site.html);
    assert.deepEqual(stats, [...cities.map(stripEntry), ...FIXED_STATS]);
    assert.ok(stats.includes('Tri-Cities · Coming soon'), `Tri-Cities missing from ${JSON.stringify(stats)}`);
  });

  test('layout: no sideways scroll or spill at 320 to 1280px, four columns on desktop', { skip: layoutSkip }, async (t) => {
    const report = await checkLayout(chrome, site.dist, WIDTHS);
    assertNoLayoutProblems(t, report);
    const at = (w) => report.results.find((r) => r.width === w);
    assert.equal(at(1280).columns, 4, 'four columns at 1280px');
    assert.equal(at(360).columns, 1, 'one column at 360px');
    for (const r of report.results) assert.equal(r.cards, cities.length);
  });
});

describe('adding a fifth city is one line in cities.ts and nothing else', () => {
  let site;
  before(() => {
    site = buildSite({ cityLine: FIXTURE_LINE });
  });
  after(() => site?.cleanup());

  test('CityRoster shows the fixture city, with a CTA derived from its href', () => {
    const cards = rosterCards(site.html);
    assert.equal(cards.length, cities.length + 1);
    assert.deepEqual(cards.slice(0, cities.length), cities.map(expectedCard));
    assert.deepEqual(cards.at(-1), FIXTURE);
  });

  test('StatStrip shows the fixture city', () => {
    assert.deepEqual(stripStats(site.html), [...cities.map(stripEntry), 'Coeur d’Alene · Live', ...FIXED_STATS]);
  });

  test('layout with five cities: no sideways scroll at 360px or any other width', { skip: layoutSkip }, async (t) => {
    const report = await checkLayout(chrome, site.dist, WIDTHS);
    assertNoLayoutProblems(t, report);
    for (const r of report.results) assert.equal(r.cards, cities.length + 1);
  });
});
