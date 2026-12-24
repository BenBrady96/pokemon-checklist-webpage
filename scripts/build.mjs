import { access, cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { COMING_SOON, CONFIG, LIVE_GAMES } from './lib/collections.mjs';
import { GUIDES } from '../config/guides/index.mjs';
import { collectionPage, comingSoonPage, gamePage, guidePage, listPage, portfolioPage, rootPage, sharedPage, sitemap, tradePage, viewBrowsePage, viewPage, viewShell, withAnalytics } from './lib/pages.mjs';
import { loadViews, viewDataPath } from './lib/views.mjs';
import { DATES_FILE, contentHash, datePages, liveDates } from './lib/page-dates.mjs';
import { DEFAULT_URL, INDEXNOW_KEY, PUBLIC, ROOT } from './lib/util.mjs';

const OUT = join(ROOT, 'dist');
const SITE_URL = (process.env.SITE_URL || DEFAULT_URL).replace(/\/*$/, '/');
const VERSION = `${(process.env.GITHUB_SHA || 'local').slice(0, 7)}-${Date.now().toString(36)}`;
const TODAY = new Date().toISOString().slice(0, 10);
const WARN_BYTES = 800 * 1024 ** 2;
const MAX_BYTES = 950 * 1024 ** 2;

const URL_FILES = ['privacy.html', 'terms.html', '404.html', 'robots.txt'];
const NO_ANALYTICS = new Set(['list/index.html', 'shared/index.html', 'privacy.html']);

const finish = (path, text) => (path.endsWith('.html') && !NO_ANALYTICS.has(path) ? withAnalytics(text, SITE_URL) : text);

const exists = (path) => access(path).then(() => true, () => false);

async function listFiles(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(path));
    else files.push(path);
  }
  return files;
}

const hashes = new Map();

async function emit(path, text) {
  if (path.endsWith('index.html')) hashes.set(path.slice(0, -'index.html'.length), contentHash(text));
  await mkdir(dirname(join(OUT, path)), { recursive: true });
  await writeFile(join(OUT, path), finish(path, text));
}

await mkdir(OUT, { recursive: true });
for (const entry of await readdir(OUT)) await rm(join(OUT, entry), { recursive: true, force: true });
await cp(PUBLIC, OUT, { recursive: true });

for (const file of URL_FILES) {
  const path = join(OUT, file);
  await writeFile(path, finish(file, (await readFile(path, 'utf8')).split(DEFAULT_URL).join(SITE_URL)));
}

await emit('index.html', await rootPage({ siteUrl: SITE_URL }));
for (const game of LIVE_GAMES) await emit(`${game}/index.html`, await gamePage(game, { siteUrl: SITE_URL, today: TODAY }));
await emit('portfolio/index.html', await portfolioPage({ siteUrl: SITE_URL }));
await emit('trade/index.html', await tradePage({ siteUrl: SITE_URL }));
await emit('list/index.html', await listPage({ siteUrl: SITE_URL }));
await emit('shared/index.html', await sharedPage({ siteUrl: SITE_URL }));
for (const entry of CONFIG) await emit(`${entry.id}/index.html`, await collectionPage(entry.id, { siteUrl: SITE_URL, today: TODAY }));
for (const entry of COMING_SOON) await emit(`${entry.id}/index.html`, await comingSoonPage(entry, { siteUrl: SITE_URL, today: TODAY }));
for (const guide of GUIDES) await emit(`${guide.id}/index.html`, await guidePage(guide, { siteUrl: SITE_URL }));
const { views, setIndex } = await loadViews();
for (const game of LIVE_GAMES) {
  await emit(`data/${game}/views/shell.txt`, await viewShell(game));
  await emit(`${game}/characters/index.html`, await viewBrowsePage(game, { siteUrl: SITE_URL }));
}
for (const view of views) {
  await emit(viewDataPath(view.id), JSON.stringify(view.data));
  await emit(`${view.id}/index.html`, await viewPage(view, { siteUrl: SITE_URL }));
}
for (const [setId, index] of setIndex) await emit(`data/${setId}/views.json`, JSON.stringify(index));
const previousDates = process.env.SITE_URL ? await liveDates(SITE_URL) : null;
if (!previousDates) console.warn('Page dates: the live site wasn’t read, so changed pages have no date in the sitemap');
const pageDates = datePages(hashes, previousDates, TODAY);
await emit(DATES_FILE, JSON.stringify(pageDates));
await emit('sitemap.xml', await sitemap({ siteUrl: SITE_URL, dates: new Map(Object.entries(pageDates).map(([path, [, date]]) => [path, date])) }));
await emit(`${INDEXNOW_KEY}.txt`, INDEXNOW_KEY);

const swPath = join(OUT, 'sw.js');
const sw = await readFile(swPath, 'utf8');
const versionPattern = /const VERSION = '[^']*';/;
if (!versionPattern.test(sw)) throw new Error('sw.js: VERSION constant not found');
await writeFile(swPath, sw.replace(versionPattern, `const VERSION = '${VERSION}';`));

const shellBlock = /const SHELL = \[([\s\S]*?)\];/.exec(sw);
if (!shellBlock) throw new Error('sw.js: SHELL list not found');
const shell = [...shellBlock[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((path) => path !== './');
const missing = [];
for (const path of shell) if (!(await exists(join(OUT, path)))) missing.push(path);
if (missing.length) throw new Error(`sw.js SHELL lists files that don't exist: ${missing.join(', ')}`);

const setPages = new Set([...CONFIG, ...COMING_SOON, ...views, ...LIVE_GAMES.map((g) => ({ id: `${g}/characters` }))].map((e) => `${e.id}/index.html`));
const files = await listFiles(OUT);
const unlisted = files
  .map((file) => relative(OUT, file).split(sep).join('/'))
  .filter((path) => /\.(js|css|html)$/.test(path) && path !== 'sw.js' && path !== '404.html' && !setPages.has(path) && !shell.includes(path));
if (unlisted.length) throw new Error(`Add these to the SHELL list in sw.js so they work offline: ${unlisted.join(', ')}`);

let bytes = 0;
const byFolder = new Map();
for (const file of files) {
  const size = (await stat(file)).size;
  bytes += size;
  const folder = relative(OUT, file).split(sep).slice(0, 4).join('/').replace(/\/[^/]*\.[a-z0-9]+$/i, '');
  if (folder.startsWith('img/cards/')) byFolder.set(folder, (byFolder.get(folder) || 0) + size);
}
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
console.log(`Built dist/: ${files.length} files, ${mb(bytes)} (${CONFIG.length} collections${COMING_SOON.length ? `, ${COMING_SOON.length} coming soon` : ''}, ${views.length} character pages, ${views.filter((v) => v.indexed).length} indexed)`);
console.log(`Site URL: ${SITE_URL}`);
console.log(`Service worker version: ${VERSION}`);
if (process.argv.includes('--sizes')) {
  for (const [folder, size] of [...byFolder].sort((a, b) => b[1] - a[1])) console.log(`  ${mb(size).padStart(9)}  ${folder}`);
}
if (bytes > MAX_BYTES) throw new Error(`dist/ is ${mb(bytes)}, over the ${mb(MAX_BYTES)} budget (GitHub Pages' limit is 1 GB). Move card images to another host before adding more sets.`);
if (bytes > WARN_BYTES) console.warn(`Warning: dist/ is ${mb(bytes)}. GitHub Pages' limit is 1 GB, so plan another image host before it grows much more.`);
