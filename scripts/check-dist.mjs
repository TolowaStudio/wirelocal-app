// Post-build checks for TS-4425. Run: npm test (builds first).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const fail = [];
for (const f of ['favicon.ico', 'favicon.png', 'og-image.png', 'sitemap-index.xml'])
  if (!existsSync(`dist/${f}`)) fail.push(`dist/${f} missing`);

// PNG width/height live in the IHDR chunk at bytes 16-23.
const pngSize = (f) => { const b = readFileSync(f); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
for (const [f, w, h] of [['og-image.png', 1200, 630], ['favicon.png', 32, 32]]) {
  if (!existsSync(`dist/${f}`)) continue;
  const [gw, gh] = pngSize(`dist/${f}`);
  if (gw !== w || gh !== h) fail.push(`dist/${f} is ${gw}x${gh}, expected ${w}x${h}`);
}
// favicon.ico header: bytes 6 and 7 are width and height (0 means 256).
if (existsSync('dist/favicon.ico')) {
  const ico = readFileSync('dist/favicon.ico');
  if (ico[6] !== 32 || ico[7] !== 32) fail.push(`dist/favicon.ico is ${ico[6]}x${ico[7]}, expected 32x32`);
}

const index = existsSync('dist/sitemap-index.xml') ? readFileSync('dist/sitemap-index.xml', 'utf8') : '';
const child = existsSync('dist/sitemap-0.xml') ? readFileSync('dist/sitemap-0.xml', 'utf8') : '';
if (!index.includes('sitemap-0.xml')) fail.push('sitemap-index.xml does not list sitemap-0.xml');
for (const p of ['https://wirelocal.app/', 'https://wirelocal.app/privacy/', 'https://wirelocal.app/terms/'])
  if (!child.includes(`<loc>${p}</loc>`)) fail.push(`sitemap missing ${p}`);

const homeHtml = existsSync('dist/index.html') ? readFileSync('dist/index.html', 'utf8') : '';
if (!homeHtml) fail.push('dist/index.html missing');
else {
  if (!/<meta\s+property="og:image"\s+content="[^"]*og-image\.png"/i.test(homeHtml))
    fail.push('dist/index.html: missing og:image meta pointing at og-image.png');
  if (!/<link\s+rel="icon"[^>]*href="\/favicon\.ico"/i.test(homeHtml))
    fail.push('dist/index.html: missing favicon.ico link in head');
  if (!/<link\s+rel="icon"[^>]*href="\/favicon\.png"/i.test(homeHtml))
    fail.push('dist/index.html: missing favicon.png link in head');
}

const walk = (d) => !existsSync(d) ? [] : readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
for (const f of walk('src')) {
  const t = readFileSync(f, 'utf8');
  if (/href="#"/.test(t)) fail.push(`${f}: href="#"`);
}
// Rejected vendor: scan every file that ships (source, public/, built dist/, server and deploy config).
// Everything is read except known binary formats, so no text extension (.ts, .tsx, .mdx, .cjs...) can slip past.
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|eot|pdf|zip|gz|mp[34]|webm|mov)$/i;
const vendor = new RegExp('cloud' + 'flare', 'i');
const shipped = [
  ...walk('src'), ...walk('public'), ...walk('dist'),
  ...['nginx.conf', 'Dockerfile', 'astro.config.mjs', 'package.json'].filter(existsSync),
  ...walk('.github'),
].filter((f) => !BINARY.test(f));
for (const f of shipped)
  if (vendor.test(readFileSync(f, 'utf8'))) fail.push(`${f}: mentions the old edge vendor`);

// App badges: "coming soon" text only, no store artwork or links, URL constants empty.
{
  const badges = readFileSync('src/components/AppBadges.astro', 'utf8');
  for (const c of ['APP_STORE_URL', 'GOOGLE_PLAY_URL'])
    if (!new RegExp(`${c}\\s*=\\s*''`).test(badges)) fail.push(`AppBadges.astro: ${c} is not empty`);
  const home = existsSync('dist/index.html') ? readFileSync('dist/index.html', 'utf8') : '';
  if (!home.includes('Coming soon to iOS and Android')) fail.push('dist/index.html: missing "Coming soon to iOS and Android"');
  if (/apps\.apple\.com|play\.google\.com|Download on the App Store|Get it on Google Play/i.test(home))
    fail.push('dist/index.html: store badge artwork or link is back');
}

for (const page of ['privacy', 'terms']) {
  const srcPath = `src/pages/${page}.astro`;
  const distPath = `dist/${page}/index.html`;
  const src = readFileSync(srcPath, 'utf8');
  const html = existsSync(distPath) ? readFileSync(distPath, 'utf8') : '';
  if (src.includes('May 17, 2025') || html.includes('May 17, 2025'))
    fail.push(`${srcPath}: still contains "May 17, 2025"`);
  const LAST_UPDATED = 'November 27, 2026';
  if (!/const\s+lastUpdated\s*=\s*['"]November 27, 2026['"]/.test(src))
    fail.push(`${srcPath}: lastUpdated is not '${LAST_UPDATED}'`);
  if (!html.includes(`Last updated: ${LAST_UPDATED}`))
    fail.push(`${distPath}: rendered "Last updated" is not ${LAST_UPDATED}`);
}

// Legal body copy must be real, not empty or a placeholder.
for (const [page, heading, minLen] of [['privacy', /<h2[^>]*>/, 2000], ['terms', /<h2[^>]*>/, 1500]]) {
  const html = existsSync(`dist/${page}/index.html`) ? readFileSync(`dist/${page}/index.html`, 'utf8') : '';
  const main = (html.match(/<main[\s\S]*<\/main>/i) ?? [html])[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  if (main.length < minLen) fail.push(`dist/${page}/index.html: body copy is only ${main.length} chars, expected >= ${minLen}`);
  if (!heading.test(html)) fail.push(`dist/${page}/index.html: no section headings`);
  if (/lorem ipsum|placeholder|\bTODO\b|\bTBD\b/i.test(main)) fail.push(`dist/${page}/index.html: placeholder text in body`);
}

const privacySrc = readFileSync('src/pages/privacy.astro', 'utf8');
const privacyHtml = existsSync('dist/privacy/index.html') ? readFileSync('dist/privacy/index.html', 'utf8') : '';
for (const [label, content] of [
  ['src/pages/privacy.astro', privacySrc],
  ['dist/privacy/index.html', privacyHtml],
]) {
  if (!/Google Fonts,\s*a third party/i.test(content))
    fail.push(`${label}: missing Google Fonts third-party disclosure`);
  if (!/<h2[^>]*>Children's privacy<\/h2>/.test(content))
    fail.push(`${label}: missing Children's privacy heading`);
  if (!content.includes('Wire Local is not directed at children under 13.'))
    fail.push(`${label}: missing "under 13" children's sentence`);
}

if (fail.length) { console.error(fail.join('\n')); process.exit(1); }
console.log('dist checks passed');
