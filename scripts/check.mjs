import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { COMING_SOON, CONFIG, GAMES, LIVE_GAMES, loadCatalog, loadModel, loadRaw, dataDir } from './lib/collections.mjs';
import { GUIDES } from '../config/guides/index.mjs';
import { IMAGES_REPO, PUBLIC, ROOT, TEMPLATES, exists, readJson } from './lib/util.mjs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const element = () => ({ addEventListener() {}, append() {}, querySelector: element, querySelectorAll: () => [], setAttribute() {}, classList: { add() {}, remove() {}, toggle() {} }, style: { setProperty() {} }, dataset: {} });
globalThis.window ??= { addEventListener() {} };
globalThis.document ??= { getElementById: element, querySelector: element, querySelectorAll: () => [], createElement: element, documentElement: element(), head: element() };
globalThis.matchMedia ??= () => ({ matches: false });

const stored = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, String(value)),
    removeItem: (key) => stored.delete(key),
    key: (i) => [...stored.keys()][i] ?? null,
    get length() { return stored.size; },
  },
});

const { encodeCollection, decodeCode, resolveCode, parseSyncText, parseBackup, collectionBytes, toBase64Url } = await import('../public/js/core/codec.js');
const { backupFile, mergeBackupPins } = await import('../public/js/core/transfer.js');
const { parseQuickAdd, quickAddQty } = await import('../public/js/set/quickadd.js');
const { tierWorth } = await import('../public/js/core/worth.js');
const { ratesOf, valueUsd } = await import('../public/js/core/pricing.js');

let failures = 0;
let checks = 0;
function check(ok, message) {
  checks++;
  if (!ok) {
    failures++;
    console.error(`✗ ${message}`);
  }
}
const sameCounts = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

let seed = 42;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

function committedCards(id) {
  const path = relative(ROOT, join(dataDir(id), 'cards.json')).split(sep).join('/');
  try {
    return JSON.parse(execFileSync('git', ['show', `HEAD:${path}`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 })).cards;
  } catch {
    return null;
  }
}

const models = new Map();
for (const entry of CONFIG) {
  const raw = await loadRaw(entry.id);
  check(raw, `${entry.id}: has public/data/…/cards.json (run npm run sets)`);
  if (!raw) continue;
  check(raw.cards.length, `${entry.id}: has at least one card, or its page is noindexed and Google reports it`);
  let model;
  try {
    model = await loadModel(entry.id, { raw });
  } catch (err) {
    check(false, `${entry.id}: ${err.message}`);
    continue;
  }
  models.set(entry.id, model);

  const idx = model.cards.map((c) => c.idx);
  check(idx.every((i) => Number.isInteger(i) && i >= 0) && new Set(idx).size === idx.length, `${entry.id}: card positions (idx) are unique whole numbers`);
  const before = committedCards(entry.id);
  if (before) {
    const now = new Map(model.cards.map((c) => [c.id, c.idx]));
    const moved = before.filter((c) => now.has(c.id) && now.get(c.id) !== c.idx).map((c) => c.id);
    check(!moved.length, `${entry.id}: cards changed position since the last commit, which breaks existing share links: ${moved.slice(0, 8).join(', ')}`);
  }
  check(raw.cards.every((c) => (c.cm == null || (Number.isInteger(c.cm) && c.cm > 0)) && (!c.cmFoil || c.cm)), `${entry.id}: Cardmarket ids are whole numbers, and only cards with one are marked as foil copies`);
  const prices = await readJson(join(dataDir(entry.id), 'prices.json'));
  if (prices) check(Object.values(prices.cards).every((p) => p.eur == null || (Number.isFinite(p.eur) && p.eur >= 0 && Number.isInteger(p.cm))), `${entry.id}: Cardmarket prices are numbers with a product id`);

  for (let i = 1; i < model.visibleTiers.length; i++) {
    const [a, b] = [model.visibleTiers[i - 1], model.visibleTiers[i]];
    check(a.cards.length < b.cards.length && a.cards.every((c) => b.cards.includes(c)), `${entry.id}: ${a.label} is inside ${b.label}`);
  }
  check(model.jumps.every((j) => model.groups.some((g) => g.id === j.id)), `${entry.id}: every jump bar button has a group to count its cards`);
  const codes = model.cards.map((c) => c.code).filter(Boolean);
  check(new Set(codes.map((c) => c.toUpperCase())).size === codes.length, `${entry.id}: quick-add codes are unique`);
  check(model.syncKey && /^[A-Za-z0-9]{1,16}$/.test(model.syncKey), `${entry.id}: sync key`);

  const images = await readJson(join(dataDir(entry.id), 'images.json'));
  if (images) {
    const missing = model.cards.filter((c) => !model.hasImage(c)).map((c) => c.id);
    if (missing.length) console.warn(`⚠ ${entry.id}: ${missing.length} card(s) without an image: ${missing.slice(0, 8).join(', ')}`);
  }

  for (let round = 0; round < 3; round++) {
    const counts = {};
    for (const card of model.cards) {
      const r = random();
      if (r < 0.4) counts[card.id] = r < 0.05 ? 2 + Math.floor(random() * 120) : 1;
    }
    const expected = Object.fromEntries(Object.entries(counts).map(([k, n]) => [k, Math.min(99, n)]));
    const decoded = decodeCode(encodeCollection(model, counts));
    check(decoded?.key === model.syncKey && sameCounts(resolveCode(decoded, model), expected), `${entry.id}: sync code round trip ${round + 1}`);
  }
}

const tiersOf = (id) => models.get(id)?.visibleTiers.map((t) => t.id).join(' ');
check(tiersOf('pokemon/30th-celebration') === 'standard master grand', `30th Celebration tiers: ${tiersOf('pokemon/30th-celebration')}`);
check(tiersOf('pokemon/mega-evolution') === 'standard master grand', `Mega Evolution tiers: ${tiersOf('pokemon/mega-evolution')}`);
check(tiersOf('pokemon/sv-black-star-promos') === 'standard' && tiersOf('pokemon/me-black-star-promos') === 'standard', `Promo lists have no tiers: ${tiersOf('pokemon/sv-black-star-promos')} and ${tiersOf('pokemon/me-black-star-promos')}`);
check(tiersOf('pokemon/me-energy') === 'standard' && tiersOf('pokemon/sv-energy') === 'standard', `Energy tiers: ${tiersOf('pokemon/me-energy')} and ${tiersOf('pokemon/sv-energy')}`);
check(models.get('pokemon/me-energy')?.cards.length === 16 && models.get('pokemon/sv-energy')?.cards.length === 24, 'Energy lists are the 16 ME and 24 SV Basic Energy cards');
for (const model of models.values()) {
  const ids = model.sections.map((s) => s.id);
  check(!ids.includes('special') && !ids.includes('variant') && !model.cards.some((c) => c.base), `${model.id}: no stamped or other special prints`);
  const tierCards = (tier) => model.sections.filter((s) => s.tier === tier).flatMap((s) => model.cardsBySection.get(s.id));
  const thirtieth = model.id === 'pokemon/30th-celebration';
  check((thirtieth || tierCards('master').every((c) => c.variant || (c.section === 'tokens' && c.ctype === 'token'))) && tierCards('standard').every((c) => !c.variant), `${model.id}: Master adds only variants (reverse holos, patterns and 1st Editions, or other rarities) and tokens`);
  if (model.game.id !== 'pokemon') continue;
  if (ids.includes('secret') && !thirtieth) {
    check(model.getTier('master').sections.every((s) => ids.indexOf(s.id) < ids.indexOf('secret')) && model.lowestTier('secret')?.id === 'grand', `${model.id}: secret rares come after the reverse holos and patterns, in Grand Master`);
  }
  if (model.kind === 'expansion' || model.kind === 'energy') check(!model.cards.some((c) => c.rarity === 'P' && !(thirtieth && c.section === 'stamped')), `${model.id}: promos are only in the promo lists, special collections and 30th Celebration’s stamped prints`);
  if (model.kind === 'energy') check(model.sections.every((s) => s.id === 'main'), `${model.id}: energy lists have only their numbered cards`);
}
check(models.get('pokemon/me-black-star-promos')?.cardById.get('094')?.note === '30th Celebration Tech Sticker Collection', 'ME Black Star Promos have the 30th Celebration product notes');
const meg = models.get('pokemon/mega-evolution');
check(meg?.visibleTiers.map((t) => t.cards.length).join() === `${meg?.cardsBySection.get('main').length},${meg?.cards.length - meg?.cardsBySection.get('secret').length},${meg?.cards.length}`, 'Mega Evolution tiers are main set, then reverse holos, then secret rares');
const thirty = models.get('pokemon/30th-celebration');
const thirtyFull = thirty ? await loadModel('pokemon/30th-celebration', { links: true }) : null;
const THIRTY_EXTRA = ['rgb', 'promos', 'partners', 'energy', 'cosmos', 'stamped', 'decks'];
const tierSizes = (model) => model?.visibleTiers.map((t) => t.cards.length).join();
check(tierSizes(thirtyFull) === '128,188,288', `30th Celebration tier sizes with its linked promos and Energy are 128, 188 and 288 (got ${tierSizes(thirtyFull)})`);
check(tierSizes(thirty) === '128,188,236', `30th Celebration’s own cards are 128, 188 and 236 (got ${tierSizes(thirty)})`);
check(thirtyFull?.cardCount === 288 && thirty?.cardCount === 288, '30th Celebration says it has 288 cards');
check(thirtyFull?.sections.map((s) => s.id).join() === ['main', 'secret', 'classic', ...THIRTY_EXTRA].join(), '30th Celebration order is main set, secret rares, Classic Collection, RGB Mews, promos, First Partners, Energy, Cosmos Holos, stamped prints, then the Battle Decks');
check(thirty?.cardsBySection.get('cosmos').every((c) => c.variant === 'Cosmos Holo') && thirty.cardsBySection.get('stamped').every((c) => /stamp/.test(c.variant)), '30th Celebration keeps its Cosmos Holos apart from its stamped prints');
if (thirty) {
  const deck = thirty.cardsBySection.get('decks');
  const energyFrom = deck.findIndex((c) => /Energy$/.test(c.name));
  check(deck.length === 34 && deck.slice(energyFrom).every((c) => /Energy$/.test(c.name)), `30th Celebration’s Battle Decks are one section of 34 cards with the Energy last (got ${deck.length})`);
  check(deck.filter((c) => c.setName === '30th Celebration').every((c) => c.variant === 'Reverse Holo' && c.img) && deck.filter((c) => c.rarity !== 'E').every((c) => c.badge === 'Reverse Holo'), '30th Celebration’s Battle Deck cards say they’re reverse holos, and its own cards there use the main set image');
  check(!deck.some((c) => /^(Espeon ex|Umbreon ex|Victini)$/.test(c.name)), 'Espeon ex, Umbreon ex and Victini aren’t repeated in the Battle Decks section');
}
check(thirtyFull?.lowestTier('secret')?.id === 'master' && thirtyFull.lowestTier('classic')?.id === 'master' && THIRTY_EXTRA.every((id) => thirtyFull.lowestTier(id)?.id === 'grand'), '30th Celebration Master adds the secret rares and Classic Collection, and everything else is Grand Master only');
if (thirtyFull) {
  const linked = thirtyFull.cards.filter((c) => c.link);
  const homeCard = (c) => models.get(c.link.set)?.cardById.get(c.link.id);
  check(linked.length === 52 && linked.every((c) => homeCard(c)?.name === c.name && c.idx == null && !thirty.cardById.has(c.id)), '30th Celebration links MEP 037–063, MEP 094–110 and MEE 009–016, with no positions of its own');
  check(linked.every((c) => thirtyFull.imageUrl(c) === models.get(c.link.set).imageUrl(homeCard(c))), '30th Celebration’s linked cards use their own list’s images');
  check(thirty.cardById.get('v01')?.idx === 216 && thirty.cardById.get('v01').name === 'Mewtwo' && thirty.cardById.get('v02')?.idx === 217 && thirty.cardById.get('v02').name === 'Eevee', 'the stamped Mewtwo and Cosmos Holo Eevee are back at positions 216 and 217');
  const own = { m001: 1, m070: 2, v01: 1, d05: 3 };
  check(encodeCollection(thirtyFull, own) === encodeCollection(thirty, own) && thirtyFull.maxIdx === thirty.maxIdx, 'linked cards never change a 30th Celebration share code');
  check(thirtyFull.linkedId('pokemon/me-black-star-promos', '094') === 'MEP_094' && thirtyFull.linkedId('pokemon/me-energy', '009') === 'MEE_009', '30th Celebration finds a linked card from its own list');
}

const shareCode = thirty ? encodeCollection(thirty, { m001: 1, m005: 3, c08: 2 }) : '';
check(parseSyncText(`https://example.com/pokemon/30th-celebration/#sync=${shareCode}`)?.source === 'link', 'a pasted link is read');
check(parseSyncText('not a code at all') === null, 'text without a code is rejected');
const oldFile = parseBackup(JSON.stringify({ app: 'binder-tracker', version: 2, collections: { 'pokemon/151': { cards: { '001': 2, '004': 0 } } } }));
check(oldFile?.entries.length === 1 && oldFile.entries[0].id === 'pokemon/151' && oldFile.entries[0].tier === null && oldFile.name === '' && sameCounts(oldFile.entries[0].counts, { '001': 2 }), 'older backup files load');
const exportedAt = new Date(Date.UTC(2026, 9, 12, 9, 0));
const newFile = parseBackup(JSON.stringify(backupFile([{ id: 'pokemon/151', counts: { '001': 2, '004': 1 }, tier: 'master' }], { name: 'Sam', history: [], exported: exportedAt })));
check(newFile?.name === 'Sam' && newFile.created === exportedAt.getTime() && newFile.entries.length === 1 && newFile.entries[0].tier === 'master' && sameCounts(newFile.entries[0].counts, { '001': 2, '004': 1 }), 'export files round trip with name and tier');
check(parseBackup(JSON.stringify({ cards: { m001: 2 } })) === null, 'a file without collections isn’t read as a backup');

if (thirty) {
  const qa = (text) => parseQuickAdd(text, thirty);
  check(qa('1-22').counts.size === 22 && qa('C1-C5').counts.size === 5, '30th quick add ranges');
  check(qa('RGB').counts.size === 3 && qa('R/RGB').counts.get('rgb-r') === 1 && qa('g/rgb x3').counts.get('rgb-g') === 3, '30th quick add RGB Mews');
  check(qa('V1').invalid.length === 1 && qa('E9').invalid.length === 1 && qa('P94').invalid.length === 1, '30th quick add has no variant, Basic Energy or promo codes');
  check(qa('159').invalid.length === 1 && qa('12/158').counts.has('m012') && qa('55x2').counts.get('m055') === 2, '30th quick add edge cases');
  check(qa('1\u201422').counts.size === 22 && qa('3 \u2013 5').counts.size === 3, '30th quick add reads en and em dashes from phone keyboards as ranges');
}
if (meg) {
  const r = parseQuickAdd('1-3, R1-R3, 188x2', meg);
  check(r.counts.size === 6 && r.counts.get('001-rh') === 1 && !r.counts.has('003-rh') && r.counts.get('188') === 2 && !r.invalid.length, 'Mega Evolution quick add with reverse holos');
  check(parseQuickAdd('R3', meg).invalid.length === 1 && parseQuickAdd('R180-R200', meg).invalid.length === 1, 'Mega Evolution quick add rejects missing reverse holos and numbers past the set');
}
check(quickAddQty('owned', 0, 2) === 2 && quickAddQty('owned', 3, 2) === 3 && quickAddQty('owned', 1, 1) === 1, 'Mark owned counts the copies typed and never lowers a count');
check(quickAddQty('add', 1, 2) === 3 && quickAddQty('missing', 3, 1) === 0, 'Add +1 each adds the copies typed and Mark missing clears them');
if (meg) {
  const megKey = `bt:v1:c:${meg.id}`;
  const megPrices = await readJson(join(PUBLIC, 'data', meg.id, 'prices.json'));
  const usdOf = (c) => valueUsd(megPrices.cards[c.id], ratesOf(megPrices));
  const priced = (tier) => meg.getTier(tier).cards.find((c) => usdOf(c) > 0 && (tier === 'standard' || !meg.inTier(c, 'standard')));
  const [inside, outside] = [priced('standard'), priced('grand')];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => ({ ok: true, json: () => readJson(fileURLToPath(url)) });
  localStorage.setItem(megKey, JSON.stringify({ v: 1, q: { [inside.id]: 3, [outside.id]: 1 }, updated: 1 }));
  const [standard, grand] = [await tierWorth(meg.id, 'standard'), await tierWorth(meg.id, 'grand')];
  check(standard === usdOf(inside) && Math.abs(grand - standard - usdOf(outside)) < 0.001, `a set tile’s value counts each card in the chosen tier once (got ${standard} and ${grand})`);
  localStorage.removeItem(megKey);
  globalThis.fetch = realFetch;
}
const today = new Date().toISOString().slice(0, 10);
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !Number.isNaN(Date.parse(s));
const textsOf = (value) => (typeof value === 'string' ? [value]
  : Array.isArray(value) ? value.flatMap(textsOf)
    : value && typeof value === 'object' ? Object.values(value).flatMap(textsOf) : []);
const citedIn = (value) => textsOf(value).flatMap((s) => [...s.matchAll(/\[([a-z0-9-]+)\]/g)].map((m) => m[1]));
function checkSources(id, guide, cited) {
  const ids = new Set(guide.sources.map((s) => s.id));
  check(ids.size === guide.sources.length && guide.sources.every((s) => s.publisher && s.title && /^https:\/\//.test(s.url) && (!s.date || isDate(s.date))), `${id}: guide sources have unique ids, a publisher, a title and an https link`);
  const unknown = [...new Set(cited.filter((s) => !ids.has(s)))];
  check(!unknown.length, `${id}: guide cites sources it doesn't list: ${unknown.join(', ')}`);
  const unused = [...ids].filter((s) => !cited.includes(s));
  check(!unused.length, `${id}: guide lists sources nothing cites: ${unused.join(', ')}`);
  const dashed = textsOf(guide).filter((s) => s.includes('—'));
  check(!dashed.length, `${id}: guide text has em dashes: ${dashed.map((s) => s.slice(0, 50)).join(' | ')}`);
}
const syncKeys = new Map([...models.values()].map((m) => [m.syncKey.toUpperCase(), m.id]));
const KEY_PREFIX = { yugioh: 'Y', lorcana: 'I' };
const prefixFits = (game, key) => Object.entries(KEY_PREFIX).every(([g, prefix]) => (g === game) === key.toUpperCase().startsWith(prefix));
const launchStep = (entry) => {
  if (entry.game === 'lorcana') return `When LorcanaJSON lists its cards, move it from UPCOMING into the set list in config/lorcana/sets.mjs and run npm run sets -- --only ${entry.id}`;
  if (entry.game === 'yugioh') return `When YGOPRODeck lists its cards, add launch: true to its UPCOMING entry in config/yugioh/sets.mjs and follow the launch-set skill in .claude/skills`;
  if (entry.source === 'tcgplayer') return `When TCGplayer lists its cards, move it from UPCOMING to HAND in config/pokemon/sets.mjs with its group in tcgplayer and run npm run sets -- --only ${entry.slug}`;
  return `When TCGdex has ${entry.tcgdex}, move it from UPCOMING to HAND in config/pokemon/sets.mjs and run npm run sets -- --only ${entry.slug}`;
};
for (const entry of [...COMING_SOON, ...CONFIG.filter((e) => e.guide)]) {
  const { guide, id } = entry;
  const live = CONFIG.includes(entry);
  check(guide.name && isDate(guide.released) && isDate(guide.updated) && isDate(guide.published), `${id}: guide has a name and release, published and checked dates`);
  checkSources(id, guide, [
    ...citedIn(guide),
    guide.releaseSource, guide.productsSource, guide.cardCount?.source,
    ...[...(guide.dates || []), ...(guide.previews || [])].map((x) => x.source),
    ...guide.products.flatMap((p) => (p.rrp || []).map((r) => r.source)),
  ].filter(Boolean));
  check(guide.releaseSource && (guide.dates || []).every((d) => isDate(d.date) && d.source), `${id}: the release date and every key date have a source`);
  check(Array.isArray(guide.products) && guide.products.every((p) => Number.isInteger(p.tcg) && p.name && p.contents && (p.rrp || []).every((r) => r.price > 0 && /^(gbp|usd|eur)$/.test(r.currency) && r.store && r.source)), `${id}: every guide product has a TCGplayer id, a name and contents, and shop prices name a store and a source`);
  check(!guide.products.length || guide.productsSource, `${id}: a guide with products names the source of their contents (productsSource)`);
  check(!guide.productGroups || (Array.isArray(guide.productGroups) && guide.productGroups.every(Number.isInteger)), `${id}: productGroups is a list of TCGplayer group ids`);
  check(!guide.releaseWindow || (guide.releaseWindow.short && guide.releaseWindow.long), `${id}: a release window has a short and a long form`);
  check(!guide.cardCount || (typeof guide.cardCount.text === 'string' && guide.cardCount.text && guide.cardCount.source), `${id}: cardCount has a text and a source`);
  check(new Set(guide.products.map((p) => p.tcg)).size === guide.products.length, `${id}: guide products aren't listed twice`);
  if (!live) {
    const key = entry.syncKey || '';
    check(/^[A-Za-z0-9]{1,16}$/.test(key) && !syncKeys.has(key.toUpperCase()), `${id}: sync key ${key} is valid and not used by ${syncKeys.get(key.toUpperCase())}`);
    check(COMING_SOON.filter((e) => e.syncKey?.toUpperCase() === key.toUpperCase()).length === 1, `${id}: no other coming-soon set reserves sync key ${key}`);
    check(prefixFits(entry.game, key), `${id}: sync key ${key} follows its game's prefix (Yu-Gi-Oh! Y, Lorcana I, no other game's)`);
    if (today >= guide.released) console.warn(`⚠ ${id} came out on ${guide.released}. ${launchStep(entry)}`);
  }
}
for (const guide of GUIDES) {
  const { id } = guide;
  check(guide.slug && guide.label && guide.title && guide.headline && guide.description && guide.lead && GAMES[guide.game] && isDate(guide.published) && isDate(guide.updated), `${id}: guide has a slug, label, title, headline, description, lead, game and published and checked dates`);
  check(new Set(guide.sections.map((s) => s.id)).size === guide.sections.length && guide.sections.every((s) => s.id && s.heading && (s.paragraphs?.length || s.list?.length)), `${id}: every guide section has a unique id, a heading and some text`);
  check(guide.faq.every((f) => f.q && f.a), `${id}: every FAQ has a question and an answer`);
  checkSources(id, guide, citedIn(guide));
}

for (const dir of [PUBLIC, TEMPLATES]) {
  for (const name of (await readdir(dir)).filter((n) => n.endsWith('.html'))) {
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(await readFile(join(dir, name), 'utf8'))?.[1] || '';
    const directives = new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).filter(([key]) => key).map(([key, ...sources]) => [key, sources]));
    const sources = ['default-src', 'script-src', 'style-src'].flatMap((key) => directives.get(key) || []);
    check(directives.has('default-src') && sources.every((s) => s.startsWith("'")), `${relative(ROOT, join(dir, name)).split(sep).join('/')}: has a Content-Security-Policy that only loads scripts and styles from the site itself`);
  }
}

const readPublic = (path) => readFile(join(PUBLIC, path)).catch(() => null);
for (const game of LIVE_GAMES) {
  const dir = `data/scan/${game}`;
  const scan = await readJson(join(PUBLIC, dir, 'index.json'));
  check(scan, `public/${dir}/index.json exists (run npm run scan-index)`);
  if (!scan) continue;
  const key = (set, imageId, name, printed) => `${set} ${imageId} ${name} ${printed}`;
  const gameModels = [...models].filter(([, model]) => model.game.id === game);
  const printings = scan.layout === 'printings';
  const expected = [];
  for (const [id, model] of gameModels) {
    for (const card of model.cards) {
      if (!model.hasImage(card)) continue;
      if (printings) expected.push(card.imageId);
      else if (!card.variant) expected.push(key(id, card.imageId, card.name, card.printed));
    }
  }
  const indexed = printings ? scan.cards.map(([imageId]) => imageId) : scan.cards.map(([set, imageId, name, printed]) => key(scan.sets[set], imageId, name, printed));
  if (printings) {
    const broken = scan.cards.flatMap(([imageId, , list]) => list.filter(([s, cardId]) => !models.get(scan.sets[s])?.cardById.has(cardId)).map(([s, cardId]) => `${imageId} ${scan.sets[s]} ${cardId}`));
    check(!broken.length, `${game} scan index printings all point at real cards (run npm run scan-index): ${broken.slice(0, 4).join(', ')}`);
  }
  const have = new Set(indexed);
  const want = new Set(expected);
  const missing = [...want].filter((k) => !have.has(k));
  const stale = indexed.filter((k) => !want.has(k));
  check(!missing.length && !stale.length, `${game} scan index matches the card lists (run npm run scan-index): ${missing.length} missing, ${stale.length} stale ${[...missing, ...stale].slice(0, 4).join(', ')}`);
  const vectors = await readPublic(`${dir}/index.bin`);
  check(vectors?.length === scan.cards.length * scan.model.dims, `${game} scan index.bin has one vector per card`);
  const modelFile = await readPublic(scan.model.file);
  check(modelFile && modelFile.length === scan.model.bytes && createHash('sha256').update(modelFile).digest('hex') === scan.model.sha256, `public/${scan.model.file} matches the size and SHA-256 in ${dir}/index.json`);
  const wasm = await readPublic(scan.runtime.file);
  check(wasm?.length === scan.runtime.bytes, `public/${scan.runtime.file} is vendored (ONNX Runtime Web ${scan.runtime.version})`);
}
for (const path of ['js/vendor/ort/ort.wasm.min.mjs', 'js/vendor/ort/ort-wasm-simd-threaded.mjs']) check(await readPublic(path), `public/${path} is vendored`);

const big = models.get('pokemon/ascended-heroes');
check(big && big.cards.length > 255, 'a set with more than 255 entries exists and round-trips (Ascended Heroes)');

const { encodeTrade, decodeTrade, encodeProposal, decodeProposal, encodeList, decodeList, encodeViewShare, decodeViewShare, readTradeText, cleanName, inflate } = await import('../public/js/trade/trade-code.js');
const { balance, standing, spareOf, buildLists, bump, emptyDraft } = await import('../public/js/trade/trade-data.js');
const tradeSets = ['pokemon/151', 'pokemon/mega-evolution', 'pokemon/30th-celebration'].map((id, i) => {
  const model = models.get(id);
  const counts = {};
  for (const card of model?.cards || []) {
    const r = random();
    if (r < 0.35) counts[card.id] = r < 0.06 ? 2 + Math.floor(random() * 120) : 1;
  }
  return { model, counts, tier: ['standard', 'master', 'grand'][i] };
}).filter((s) => s.model);
const capped = (counts) => Object.fromEntries(Object.entries(counts).map(([k, n]) => [k, Math.min(99, n)]));
const created = Date.UTC(2026, 9, 9, 12, 30);
let plainTrade = '';
for (const compress of [true, false]) {
  const code = await encodeTrade({ name: '  Zoë \n Smith ', created, sets: tradeSets }, { compress });
  if (!compress) plainTrade = code;
  const back = await decodeTrade(code);
  check(back?.kind === 'trade' && back.name === 'Zoë Smith' && back.created === created && back.sets.length === tradeSets.length
    && back.sets.every((s, i) => s.tier === tradeSets[i].tier && s.decoded.key === tradeSets[i].model.syncKey && s.decoded.n === tradeSets[i].model.maxIdx + 1
      && sameCounts(resolveCode(s.decoded, tradeSets[i].model), capped(tradeSets[i].counts))), `trade code round trip (${compress ? 'compressed' : 'uncompressed'})`);
  check((await readTradeText(`Here you go https://example.com/trade/#t=${code}`))?.sets?.length === tradeSets.length, `a pasted trade link is read (${compress ? 'compressed' : 'uncompressed'})`);
}
check((await readTradeText(plainTrade))?.kind === 'trade', 'a bare trade code is read');
check(await decodeTrade(plainTrade.slice(0, Math.floor(plainTrade.length / 2))) === null, 'a cut-off trade code is rejected');
check(await decodeProposal(plainTrade) === null, 'a trade code isn’t read as a proposed trade');
check(await readTradeText('hello there, no code here') === null, 'text without a trade code is rejected');
const fromSync = await readTradeText(`https://example.com/pokemon/30th-celebration/#sync=${shareCode}`);
check(fromSync?.kind === 'trade' && fromSync.source === 'sync' && fromSync.sets[0].decoded.key === thirty?.syncKey, 'a set share link is read as a one-set trade code');
check(cleanName(`a\u0000b ${'x'.repeat(40)}`) === `ab ${'x'.repeat(21)}`, 'trade names lose control characters and are capped at 24 characters');
const bomb = new Uint8Array(await new Response(new Blob([new Uint8Array(2 * 1024 * 1024)]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
check(await inflate(bomb).then(() => false, () => true), 'a code that inflates past the limit is rejected');

const exportCode = await encodeTrade({ name: 'Sam', created, sets: tradeSets });
const exported = await readTradeText(`https://example.com/#sync=${exportCode}`);
check(exported?.kind === 'trade' && exported.name === 'Sam' && exported.sets.length === tradeSets.length
  && exported.sets.every((s, i) => s.tier === tradeSets[i].tier && sameCounts(resolveCode(s.decoded, tradeSets[i].model), capped(tradeSets[i].counts))), 'an Export link with several sets is read with its name, tiers and cards');
const oneSet = tradeSets[0];
const oneCode = await encodeTrade({ name: '', created, sets: [oneSet] });
const oneLink = await readTradeText(`https://example.com/${oneSet.model.id}/#sync=${oneCode}`);
check(oneLink?.kind === 'trade' && oneLink.sets.length === 1 && oneLink.sets[0].decoded.key === oneSet.model.syncKey, 'a one-set Export link is read');
if (tradeSets.length >= 2) {
  const dotted = tradeSets.slice(0, 2).map((s) => encodeCollection(s.model, s.counts)).join('.');
  const oldBackup = await readTradeText(dotted);
  check(oldBackup?.kind === 'trade' && oldBackup.source === 'sync' && oldBackup.sets.length === 2 && oldBackup.sets.every((s) => s.tier === null), 'an older backup code with several sets is still read');
}
if (meg) {
  const early = decodeCode(toBase64Url(collectionBytes(meg, Object.fromEntries(meg.cards.map((c) => [c.id, 1])), 10)));
  check(early?.n === 10 && early.owned.length === meg.cards.filter((c) => c.idx < 10).length && early.owned.every((i) => i < 10), 'a code can be re-made for an older card count');
}

if (tradeSets.length >= 2) {
  const [a, b] = tradeSets.map((s) => s.model);
  const proposal = {
    id: 'a1b2c3d4', name: 'Sam', created,
    sets: [
      { key: a.syncKey, give: [[a.cards[0].idx, 1], [a.cards[5].idx, 3]], get: [] },
      { key: b.syncKey, give: [], get: [[b.cards[2].idx, 2]] },
    ],
  };
  const code = await encodeProposal(proposal);
  const back = await decodeProposal(code);
  check(back?.kind === 'proposal' && back.id === proposal.id && back.name === 'Sam' && back.created === created && JSON.stringify(back.sets) === JSON.stringify(proposal.sets), 'proposed trade round trip');
  check((await readTradeText(`#p=${code}`))?.kind === 'proposal' && await decodeTrade(code) === null, 'a proposed trade link is read, and isn’t a trade code');
}

const allModels = [...models.values()];
const keys = allModels.map((m) => m.syncKey.toUpperCase());
check(new Set(keys).size === keys.length, 'sync keys are unique across games, ignoring case');
for (const [game, prefix] of Object.entries(KEY_PREFIX)) {
  if (!allModels.some((m) => m.game.id === game)) continue;
  check(allModels.every((m) => (m.game.id === game) === m.syncKey.toUpperCase().startsWith(prefix)), `${GAMES[game].shortName} sync keys start with ${prefix} and no other game's do`);
}

const mixedSet = (model) => {
  const counts = {};
  for (const card of model.cards) if (random() < 0.3) counts[card.id] = 1 + Math.floor(random() * 3);
  return { model, counts, tier: 'master' };
};

const ygo = allModels.filter((m) => m.game.id === 'yugioh');
const lor = allModels.filter((m) => m.game.id === 'lorcana');
if (ygo.length) {
  const repo = await exists(IMAGES_REPO);
  const missingArt = new Set();
  for (const m of ygo) {
    const others = m.sections.filter((s) => /^r-/.test(s.id));
    const tokens = m.sections.find((s) => s.id === 'tokens');
    check(m.sections.map((s) => s.id).join() === ['main', ...others.map((s) => s.id), ...(tokens ? ['tokens'] : [])].join(), `${m.id}: a main section, then one section per rarity, then any tokens`);
    check(others.every((s) => m.cardsBySection.get(s.id).every((c) => `r-${c.rarity.toLowerCase()}` === s.id)), `${m.id}: each rarity section holds only its rarity`);
    check(others.every((s) => (s.tier === 'grand') === Boolean(m.rarityById.get(m.cardsBySection.get(s.id)[0]?.rarity)?.serial)), `${m.id}: only serial-numbered rarities are in Grand Master`);
    if (tokens) check(tokens.tier === 'master' && m.cardsBySection.get('tokens').every((c) => c.ctype === 'token' && !c.variant && /^TKN\d+-EN\d+$/.test(c.printed)), `${m.id}: the Tokens section is Master and holds only English TKN tokens`);
    const mains = new Set(m.cards.filter((c) => !c.variant).map((c) => c.printed));
    check(m.cards.filter((c) => c.variant).every((c) => mains.has(c.printed)), `${m.id}: every other rarity has its main card`);
    if (repo) for (const c of m.cards) if (m.hasImage(c) && !(await exists(join(IMAGES_REPO, 'yugioh', c.imageId, 'low.webp')))) missingArt.add(c.imageId);
  }
  if (repo) check(!missingArt.size, `every Yu-Gi-Oh! artwork with a colour has its images in ${IMAGES_REPO} (run npm run images -- --game yugioh): ${[...missingArt].slice(0, 6).join(', ')}`);
  const mamo = ygo.find((m) => m.id === 'yugioh/magnificent-monsters');
  if (mamo) {
    const tiers = mamo.visibleTiers.map((t) => t.cards.length).join();
    check(tiers === '126,210,228', `Magnificent Monsters tiers are 126, 210 and 228: ${tiers}`);
    const prints = mamo.cards.filter((c) => c.printed === 'MAMO-EN016').map((c) => [c.rarity, c.print].filter(Boolean).join(' ')).join(', ');
    check(prints === 'UR, UR Extended Art, StR Extended Art, GMR', `MAMO-EN016 comes as Ultra Rare, Extended Art Ultra Rare, Extended Art Starlight Rare and Grand Master Rare: ${prints}`);
  }
  const alin = ygo.find((m) => m.id === 'yugioh/alliance-insight');
  if (alin) check(alin.getTier('standard').cards.length === 101 && alin.cardsBySection.get('tokens')?.some((c) => c.printed === 'TKN5-EN022' && c.name === 'Token: Tea & Dark Magician Girl' && c.rarity === 'SR'), `Alliance Insight keeps 101 Standard cards and lists the TKN5-EN022 token in its Tokens section: ${alin.getTier('standard').cards.length}`);
  const bp = ygo.find((m) => m.id === 'yugioh/burst-protocol');
  if (bp) check(bp.cardsBySection.get('tokens')?.some((c) => c.printed === 'TKN5-EN037'), 'Burst Protocol lists TKN5-EN037, which TCGplayer numbers TKN4-EN037');
  const duad = ygo.find((m) => m.id === 'yugioh/duelists-advance')?.cardsBySection.get('main');
  if (duad) check(duad.length === 101 && duad[0].printed === 'DUAD-EN001' && duad.at(-1).printed === 'DUAD-EN101', `Duelist's Advance runs DUAD-EN001 to DUAD-EN101: ${duad.length} cards`);
  const rich = ygo.find((m) => m.cards.some((c) => c.variant && c.code?.startsWith('SCR')) && m.codes.has('1'));
  if (rich) {
    const scr = rich.cards.find((c) => c.variant && c.code?.startsWith('SCR'));
    const r = parseQuickAdd(`1x2, ${scr.code}`, rich);
    check(!r.invalid.length && r.counts.get(rich.codes.get('1')) === 2 && r.counts.get(scr.id) === 1, `${rich.id}: Yu-Gi-Oh! quick add reads numbers and rarity codes`);
    check(parseQuickAdd('QCSR9999', rich).invalid.length === 1, `${rich.id}: Yu-Gi-Oh! quick add rejects codes that aren't in the set`);
  }
  const ygoList = ygo[0];
  const listBack = await decodeList(await encodeList({ key: ygoList.syncKey, n: ygoList.maxIdx + 1, tier: 'master', have: [[ygoList.cards[0].idx, 2]], missing: [ygoList.cards.at(-1).idx] }));
  check(listBack?.key === ygoList.syncKey && listBack.have.get(ygoList.cards[0].idx) === 2, `${ygoList.id}: Yu-Gi-Oh! trade list round trip`);
}

const LORCANA_SECTIONS = new Set(['main', 'foil', 'epic', 'enchanted', 'iconic', 'quest', 'errata']);
if (lor.length) {
  for (const m of lor) {
    check(m.sections.every((s) => LORCANA_SECTIONS.has(s.id)), `${m.id}: only main set, foil, Epic, Enchanted, Iconic, Illumineer's Quest and errata sections`);
    const mains = new Set(m.cards.filter((c) => !c.variant).map((c) => c.printed));
    check(m.cards.filter((c) => c.variant).every((c) => mains.has(c.printed)), `${m.id}: every foil and errata print has its main card`);
    if (m.kind === 'expansion') check(m.cardsBySection.get('main').every((c) => ['C', 'U', 'R', 'SR', 'L'].includes(c.rarity)), `${m.id}: the main set is Common to Legendary`);
    check(m.remoteSizes?.sm && m.remoteSizes?.lg, `${m.id}: card images link to Lorcast's size folders`);
  }
  const lorCards = lor.flatMap((m) => m.cards.filter((c) => !c.img).map((c) => Boolean(m.remoteImageId(c))));
  check(lorCards.filter(Boolean).length > lorCards.length * 0.9, `most Lorcana card images are linked from Lorcast rather than stored: ${lorCards.filter(Boolean).length} of ${lorCards.length}`);
  const sizes = (id) => models.get(id)?.visibleTiers.map((t) => t.cards.length).join();
  check(sizes('lorcana/the-first-chapter') === '204,408,420', `The First Chapter tiers are 204, 408 and 420: ${sizes('lorcana/the-first-chapter')}`);
  check(sizes('lorcana/fabled') === '205,410,448', `Fabled tiers are 205, 410 and 448: ${sizes('lorcana/fabled')}`);
  const fabled = models.get('lorcana/fabled');
  const foil = fabled?.cards.find((c) => c.code === 'F12');
  if (foil) {
    const r = parseQuickAdd('1-3, 12x2, F12', fabled);
    check(!r.invalid.length && r.counts.get(fabled.codes.get('12')) === 2 && r.counts.get(foil.id) === 1, 'Lorcana quick add reads numbers and foil codes');
    check(parseQuickAdd('F999', fabled).invalid.length === 1, 'Lorcana quick add rejects codes that aren\'t in the set');
  }
  const lorList = lor[0];
  const lorBack = await decodeList(await encodeList({ key: lorList.syncKey, n: lorList.maxIdx + 1, tier: 'grand', have: [[lorList.cards[0].idx, 3]], missing: [lorList.cards.at(-1).idx] }));
  check(lorBack?.key === lorList.syncKey && lorBack.have.get(lorList.cards[0].idx) === 3, `${lorList.id}: Lorcana trade list round trip`);
}

if (ygo.length || lor.length) {
  const mixed = [tradeSets[0], ...[...ygo.slice(0, 2), ...lor.slice(0, 2)].map(mixedSet)].filter(Boolean);
  const mixedCode = await encodeTrade({ name: 'Mixed', created, sets: mixed });
  const mixedBack = await readTradeText(`https://example.com/#sync=${mixedCode}`);
  check(mixedBack?.sets.length === mixed.length && mixedBack.sets.every((s, i) => s.decoded.key === mixed[i].model.syncKey && sameCounts(resolveCode(s.decoded, mixed[i].model), capped(mixed[i].counts))), 'an Export link with sets from every game round-trips');
  const mixedFile = parseBackup(JSON.stringify(backupFile(mixed.map((s) => ({ id: s.model.id, counts: s.counts, tier: s.tier })), { exported: new Date(created) })));
  check(mixed.every((s) => sameCounts(mixedFile?.entries.find((e) => e.id === s.model.id)?.counts || {}, capped(s.counts))), 'a backup file with every game round-trips');
}

const byIdx = (a, b) => a[0] - b[0];
for (const model of [meg, big].filter(Boolean)) {
  const have = [];
  const missing = [];
  for (const card of model.cards) {
    const r = random();
    if (r < 0.2) have.push([card.idx, r < 0.05 ? 2 + Math.floor(random() * 120) : 1]);
    else if (r < 0.5) missing.push(card.idx);
  }
  const n = model.maxIdx + 1;
  const wantHave = JSON.stringify(have.map(([i, q]) => [i, Math.min(99, q)]).sort(byIdx));
  const wantMissing = JSON.stringify(missing.slice().sort((a, b) => a - b));
  for (const compress of [true, false]) {
    const back = await decodeList(await encodeList({ name: ' Ben ', created, key: model.syncKey, n, tier: 'master', have, missing }, { compress }));
    check(back?.kind === 'list' && back.name === 'Ben' && back.created === created && back.key === model.syncKey && back.n === n && back.tier === 'master'
      && JSON.stringify([...back.have].sort(byIdx)) === wantHave && JSON.stringify(back.missing) === wantMissing, `${model.id}: trade list round trip (${compress ? 'compressed' : 'uncompressed'})`);
  }
}
const listCode = await encodeList({ key: 'MEG', n: 20, tier: 'standard', have: [[3, 2], [7, 1]], missing: null }, { compress: false });
const onlyHave = await decodeList(listCode);
check(onlyHave?.missing === null && onlyHave.counts === true && onlyHave.have.size === 2 && onlyHave.have.get(3) === 2 && onlyHave.have.get(7) === 1, 'a trade list without its missing section reads it as left out');
const noCounts = await decodeList(await encodeList({ key: 'MEG', n: 20, tier: 'standard', have: [[3, 5], [7, 1]], missing: [9], counts: false }, { compress: false }));
check(noCounts?.counts === false && noCounts.have.size === 2 && [...noCounts.have.values()].every((q) => q === 1) && noCounts.missing.join() === '9', 'a trade list with copy counts hidden carries no counts');
const emptyMissing = await decodeList(await encodeList({ key: 'MEG', n: 20, tier: 'standard', have: null, missing: [] }));
check(emptyMissing?.have === null && Array.isArray(emptyMissing.missing) && !emptyMissing.missing.length, 'an empty missing section is kept apart from a left-out one');
check(await decodeList(listCode.slice(0, Math.floor(listCode.length / 2))) === null, 'a cut-off trade list is rejected');
check(await decodeTrade(listCode) === null && await readTradeText(`https://example.com/list/#l=${listCode}`) === null, 'a trade list isn’t read as a trade code');

check(balance(0.99, 0).dir === 'even' && balance(100, 104.99).dir === 'even' && balance(100, 106).dir === 'up' && balance(106, 100).dir === 'down' && balance(0, 0).dir === 'none', 'trade fairness: even within 5% or 1 unit');
check(balance(10, 30).lean === 2 / 3 && balance(30, 10).lean === -2 / 3, 'the fairness meter leans toward whoever is ahead');
check(spareOf(3, false) === 2 && spareOf(1, false) === 0 && spareOf(1, true) === 1 && spareOf(0, true) === 0, 'spares are copies beyond the first, or every copy with single copies on');
if (meg) {
  const main = meg.cardsBySection.get('main');
  const reverse = meg.cards.find((c) => c.variant);
  const me = { sets: { [meg.id]: { tier: 'standard', n: null, q: { [main[0].id]: 3, [main[1].id]: 1 } } } };
  const friend = { sets: { [meg.id]: { tier: 'master', n: null, q: { [main[2].id]: 2, [main[3].id]: 1 } } } };
  check(standing(me, meg.id, main[2], meg).need && !standing(me, meg.id, reverse, meg).need && standing(friend, meg.id, reverse, meg).need, 'needs follow each person’s tier');
  check(!standing(me, 'pokemon/151', main[2], meg).started && !standing(me, 'pokemon/151', main[2], meg).need, 'cards in sets you haven’t started aren’t needed');
  const older = { sets: { [meg.id]: { tier: 'grand', n: main[4].idx, q: {} } } };
  check(standing(older, meg.id, main[0], meg).need && standing(older, meg.id, main[4], meg).unknown && !standing(older, meg.id, main[4], meg).need, 'cards newer than a friend’s code aren’t counted as needed');
  const sets = new Map([[meg.id, { id: meg.id, model: meg }]]);
  const ids = (list) => list.map((i) => i.card.id).sort().join();
  const plain = buildLists({ me, friend, sets, singles: { mine: false, theirs: false } });
  check(ids(plain.mySpares) === main[0].id && plain.mySpares[0].avail === 2 && ids(plain.theirSpares) === main[2].id, 'spare lists');
  check(ids(plain.theyHave) === main[2].id && ids(plain.youHave) === main[0].id, 'they have what you need, and you have what they need');
  const singles = buildLists({ me, friend, sets, singles: { mine: true, theirs: true } });
  check(ids(singles.youHave) === [main[0].id, main[1].id].sort().join() && ids(singles.theyHave) === [main[2].id, main[3].id].sort().join(), 'single copies are offered when turned on');
  check(plain.myNeeds.length === main.length - 2 && plain.myNeeds.every((i) => !i.card.variant), 'your needs are the missing cards in your tier');
  const draft = emptyDraft();
  bump(draft, 'give', meg.id, main[0].id, 1);
  bump(draft, 'give', meg.id, main[0].id, 2);
  bump(draft, 'get', meg.id, main[2].id, 1);
  const peak = draft.give[0].qty;
  bump(draft, 'give', meg.id, main[0].id, -3);
  check(peak === 3 && !draft.give.length && draft.get[0].qty === 1 && bump(draft, 'get', meg.id, main[2].id, 500) === 99, 'trade lines add up, drop at zero and stop at 99');
}

{
  const { withAnalytics } = await import('./lib/pages.mjs');
  for (const file of [join(TEMPLATES, 'collection.html'), join(PUBLIC, 'terms.html')]) {
    const page = await readFile(file, 'utf8');
    const live = withAnalytics(page, 'https://bindertracker.co.uk/');
    const name = relative(ROOT, file).split(sep).join('/');
    check(withAnalytics(page, 'http://localhost:8080/') === page, `${name}: analytics is left out of local previews`);
    check(/script-src [^;]*https:\/\/static\.cloudflareinsights\.com;/.test(live) && /connect-src [^;]*https:\/\/cloudflareinsights\.com;/.test(live), `${name}: the live CSP allows Cloudflare Web Analytics`);
    check(/<script src="https:\/\/bindertracker\.co\.uk\/js\/shared\/analytics\.js" data-token="/.test(live) && !live.includes('beacon.min.js'), `${name}: the live page loads the analytics loader, never the beacon directly`);
  }
  const loader = await readFile(join(PUBLIC, 'js', 'shared', 'analytics.js'), 'utf8');
  check(loader.includes("location.hash.includes('=')") && loader.includes('spa: false'), 'the analytics loader skips links that carry a code, and doesn’t follow URL changes');

  const counts = ({ hash = '', signal, choice = null, blocked = false } = {}) => {
    let added = 0;
    const page = { currentScript: { dataset: { token: 'test' } }, createElement: () => ({ dataset: {} }), head: { append() { added++; } } };
    const saved = { getItem(key) { if (blocked) throw new Error('blocked'); return key === 'bt:v1:nostats' ? choice : null; } };
    new Function('document', 'location', 'navigator', 'localStorage', loader)(page, { hash }, { globalPrivacyControl: signal }, saved);
    return added === 1;
  };
  check(counts() && counts({ choice: 'false' }) && counts({ hash: '#card-001' }), 'visits are counted by default, and after switching counting back on');
  check(!counts({ choice: 'true' }), 'visits aren’t counted after opting out');
  check(!counts({ signal: true }) && !counts({ blocked: true }), 'visits aren’t counted with Global Privacy Control on, or when the choice can’t be read');
  check(!counts({ hash: '#c=abc' }), 'visits aren’t counted on links that carry cards');

  const privacy = await readFile(join(PUBLIC, 'privacy.html'), 'utf8');
  const choice = await readFile(join(PUBLIC, 'js', 'pages', 'privacy.js'), 'utf8');
  const build = await readFile(join(ROOT, 'scripts', 'build.mjs'), 'utf8');
  const uncounted = /const NO_ANALYTICS = new Set\(\[(.*?)\]\)/.exec(build)?.[1] ?? '';
  check(['list/index.html', 'shared/index.html', 'privacy.html'].every((page) => uncounted.includes(`'${page}'`)), 'analytics never runs on the Trade list, Shared collection and privacy pages');
  check(choice.includes("'bt:v1:nostats'") && privacy.includes('js/pages/privacy.js') && ['stats-choice', 'stats-switch', 'stats-note'].every((id) => privacy.includes(`id="${id}"`)), 'the privacy page has the Count my visits switch');
  for (const name of ['privacy.html', 'terms.html']) {
    check((await readFile(join(PUBLIC, name), 'utf8')).includes('href="mailto:hello@bindertracker.co.uk"'), `public/${name}: has a contact email`);
  }
}

{
  const { GAME_LOGOS } = await import('./lib/collections.mjs');
  const IMAGE_HOSTS = new Set(['assets.tcgdex.net', 'tcgplayer-cdn.tcgplayer.com', 'dz3we2x72f7ol.cloudfront.net', 'ravensburger.cloud', 'upload.wikimedia.org', 'img.yugioh-card.com']);
  const LOGO_WIKI = 'archives.bulbagarden.net';
  const approved = (url) => IMAGE_HOSTS.has(new URL(url).host);
  const logoMaps = { pokemon: (await import('../config/pokemon/logos.mjs')).default, yugioh: (await import('../config/yugioh/logos.mjs')).default };
  const sets = [...CONFIG, ...COMING_SOON];
  const lost = Object.entries(logoMaps).flatMap(([game, map]) => Object.keys(map).filter((slug) => !sets.some((e) => e.game === game && e.slug === slug)));
  check(!lost.length, `every saved logo belongs to a set: ${lost.join(', ')}`);
  const unsourced = sets.filter((e) => !e.logoFile !== !e.logoFrom).map((e) => e.id);
  check(!unsourced.length, `every saved logo has its source: ${unsourced.join(', ')}`);
  const wikiFiles = [];
  const used = [...Object.values(GAME_LOGOS), ...[...CONFIG, ...COMING_SOON].flatMap((e) => [e.logo, ...Object.values(e.images || {})])].filter(Boolean);
  for (const entry of CONFIG.filter((e) => e.curated?.imageSource)) {
    for (const card of models.get(entry.id).cards) used.push(...[].concat(entry.curated.imageSource(card, models.get(entry.id).cardById)));
  }
  for (const file of (await readdir(join(ROOT, 'config'), { recursive: true })).filter((f) => /\.(mjs|json)$/.test(f))) {
    const text = await readFile(join(ROOT, 'config', file), 'utf8');
    if (text.includes(LOGO_WIKI)) wikiFiles.push(file.split(sep).join('/'));
    used.push(...(text.match(/https?:\/\/[^\s'"`<>]+?\.(?:png|jpe?g|webp|svg|gif|avif)\b/gi) || []));
  }
  used.push(...sets.map((e) => e.logoFrom).filter((url) => url && new URL(url).host !== LOGO_WIKI));
  check(wikiFiles.every((file) => file === 'pokemon/logos.mjs'), `Bulbagarden Archives is only used for Pokémon set logos: ${wikiFiles.join(', ')}`);
  const strangers = [...new Set(used.filter((url) => !approved(url)).map((url) => new URL(url).host))];
  check(used.length > 100 && !strangers.length, `images only come from approved hosts: ${strangers.join(', ')}`);
}

{
  const shipped = [];
  for (const dir of [TEMPLATES, join(PUBLIC, 'js'), join(PUBLIC, 'css')]) {
    for (const file of await readdir(dir, { recursive: true })) if (/\.(html|js|css)$/.test(file) && !file.startsWith('vendor')) shipped.push(join(dir, file));
  }
  for (const file of await readdir(PUBLIC)) if (file.endsWith('.html')) shipped.push(join(PUBLIC, file));
  const selling = [];
  for (const file of shipped) if (/brtradingpost|br trading post/i.test(await readFile(file, 'utf8'))) selling.push(relative(ROOT, file).split(sep).join('/'));
  check(shipped.length > 50 && !selling.length, `no shop links in shipped files, commented out or not: ${selling.join(', ')}`);
}

{
  const { footerSocials, rootPage } = await import('./lib/pages.mjs');
  const { SOCIALS } = await import('../public/js/shared/socials.js');
  for (const name of ['index', 'game', 'collection', 'list', 'portfolio', 'shared', 'trade', 'guide']) {
    const page = `${await readFile(join(TEMPLATES, `${name}.html`), 'utf8')}${name === 'collection' ? await readFile(join(TEMPLATES, 'partials', 'collection-body.html'), 'utf8') : ''}`;
    check(/<footer class="site-footer[\s\S]*\{\{\{footerSocials\}\}\}[\s\S]*<\/footer>/.test(page), `templates/${name}.html: the footer has the social links`);
    if (page.includes('id="dlg-menu"')) check(page.includes('{{{menuSocials}}}'), `templates/${name}.html: the menu has a Follow us group`);
  }
  for (const name of ['privacy.html', 'terms.html']) {
    check((await readFile(join(PUBLIC, name), 'utf8')).includes(footerSocials), `public/${name}: the footer social links match socials.js`);
  }
  const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(await rootPage())[1]);
  const org = ld['@graph'].find((n) => n['@type'] === 'Organization');
  check(JSON.stringify(org.sameAs) === JSON.stringify(SOCIALS.map((s) => s.url)), 'the home page JSON-LD lists the social profiles in sameAs');
}

{
  const { loadViews, VIEW_FOLDERS, INDEX_MIN, MIN_ARTIST_CARDS, slugify } = await import('./lib/views.mjs');
  const { buildView, viewDataPath, viewPrices } = await import('../public/js/core/view.js');
  const { viewBackend, sharedBackend } = await import('../public/js/view/backend.js');
  const { TRAINERS, GROUPS } = await import('../config/views/pokemon.mjs');
  const { CHARACTERS } = await import('../config/views/yugioh.mjs');
  const { collectionPage, gamePage, sitemap, viewBrowsePage, viewPage, viewShell } = await import('./lib/pages.mjs');
  const { views, byId, setIndex, reservedClash } = await loadViews();

  check(!reservedClash.length, `no set uses a slug the character pages need (${VIEW_FOLDERS.join(', ')}): ${reservedClash.join(', ')}`);
  check(new Set(views.map((v) => v.id)).size === views.length && views.every((v) => /^[a-z0-9-]+$/.test(v.slug)), 'character pages have unique ids and clean slugs');
  check(viewDataPath('pokemon/characters/mew') === 'data/pokemon/views/characters/mew.json', 'character data path');

  const rawCards = new Map();
  const cardsOf = async (setId) => {
    if (!rawCards.has(setId)) rawCards.set(setId, new Map((await loadRaw(setId)).cards.map((c) => [c.id, c])));
    return rawCards.get(setId);
  };
  for (const view of views) {
    const game = GAMES[view.game];
    let model;
    try {
      model = buildView(view.data, { game });
    } catch (err) {
      check(false, `${view.id}: ${err.message}`);
      continue;
    }
    check(view.total > 0 && model.cards.length === view.total, `${view.id}: has cards`);
    check(model.getTier('standard').cards.every((c) => !c.variant && !c.feat) && model.getTier('master').cards.length === view.total - view.featuring && model.getTier('grand').cards.length === view.total, `${view.id}: Standard has no variants, Master adds every print and Grand Master adds cards featuring the character`);
    let resolved = true;
    for (const card of view.data.cards) {
      const real = (await cardsOf(view.data.sets[card.s].id)).get(card.c);
      if (!real || real.idx !== card.x || real.name !== card.name) resolved = false;
    }
    check(resolved, `${view.id}: every card points at a real card in its set`);
    check(view.indexed === (view.total >= INDEX_MIN), `${view.id}: indexed only with ${INDEX_MIN} or more cards`);
    if (view.kind === 'artists') check(view.total >= MIN_ARTIST_CARDS, `${view.id}: artists need ${MIN_ARTIST_CARDS} or more cards`);
  }

  const tags = { pokemon: await readJson(join(ROOT, 'config', 'views', 'tags-pokemon.json')), lorcana: await readJson(join(ROOT, 'config', 'views', 'tags-lorcana.json')), yugioh: await readJson(join(ROOT, 'config', 'views', 'tags-yugioh.json')) };
  for (const entry of CONFIG) {
    const raw = await loadRaw(entry.id);
    if (!raw?.cards?.length) continue;
    const missing = raw.cards.filter((c) => (entry.game === 'yugioh' ? tags.yugioh?.[String(c.img)] === undefined : tags[entry.game]?.[entry.slug]?.[c.img || c.id] === undefined));
    check(!missing.length, `${entry.id}: ${missing.length} card(s) have no tags (run npm run tags)`);
  }

  for (const t of TRAINERS) check(byId.has(`pokemon/characters/${slugify(t.name)}`), `trainer ${t.name} has cards`);
  for (const g of GROUPS) check(byId.has(`pokemon/groups/${slugify(g.name)}`), `group ${g.name} has cards`);
  for (const c of CHARACTERS) check(byId.has(`yugioh/characters/${slugify(c.name)}`), `Yu-Gi-Oh! character ${c.name} has cards`);

  const namesIn = (id) => new Set(byId.get(id)?.data.cards.map((c) => c.name));
  const mew = namesIn('pokemon/characters/mew');
  const mewtwo = namesIn('pokemon/characters/mewtwo');
  check(mew.has('Mew') && mew.has('Mew ex'), 'Mew has Mew and Mew ex');
  check([...mew].some((n) => /Mewtwo & Mew/.test(n)) && [...mewtwo].some((n) => /Mewtwo & Mew/.test(n)), 'Mewtwo & Mew GX is on both Mew and Mewtwo');
  check(![...mew].some((n) => /Mewtwo/.test(n) && !/&/.test(n)), 'Mewtwo alone isn’t on Mew');
  check(!namesIn('pokemon/characters/charizard').has('Charizard Spirit Link'), 'Charizard Spirit Link isn’t on Charizard');
  check(namesIn('pokemon/characters/misty').has('Misty\'s Psyduck') && namesIn('pokemon/characters/psyduck').has('Misty\'s Psyduck'), 'Misty’s Psyduck counts for Misty and Psyduck');
  check(!namesIn('pokemon/characters/n').has('Unown [N]') && namesIn('pokemon/characters/n').has('N'), 'N doesn’t pick up Unown [N]');
  check(namesIn('pokemon/characters/chimchar').has('Chimchar') && !namesIn('pokemon/characters/monferno').has('Chimchar'), 'TCGdex’s wrong Pokédex number for one Chimchar is corrected');
  check(!namesIn('lorcana/characters/mickey-mouse').has('Pluto - Mickey\'s Clever Friend'), 'Pluto - Mickey’s Clever Friend isn’t on Mickey Mouse');
  check(namesIn('lorcana/characters/mickey-mouse').has('Mickey Mouse & Minnie Mouse - Adventuring Duo') && namesIn('lorcana/characters/minnie-mouse').has('Mickey Mouse & Minnie Mouse - Adventuring Duo'), 'a card with two Lorcana characters is on both');
  check(namesIn('yugioh/characters/dark-magician-girl').has('Toon Dark Magician Girl'), 'Toon Dark Magician Girl is on Dark Magician Girl');
  check(!namesIn('yugioh/characters/dark-magician').has('Dark Magician Girl'), 'Dark Magician Girl isn’t on Dark Magician');

  const girl = byId.get('yugioh/characters/dark-magician-girl');
  const girlModel = buildView(girl.data, { game: GAMES.yugioh });
  const featuredNames = new Set(girl.data.cards.filter((c) => c.feat).map((c) => c.name));
  check(['Dark Magical Curtain', 'The Dark Magicians', "Magician's Salvation"].every((n) => featuredNames.has(n)), 'cards naming Dark Magician Girl in their text are on her page');
  check(['Magician Navigation', "Magicians' Defense"].every((n) => featuredNames.has(n)), 'cards showing Dark Magician Girl only in their artwork are on her page');
  check(!girl.data.cards.some((c) => c.feat && c.ctype !== 'token' && /Dark Magician Girl/.test(c.name)), 'cards named after Dark Magician Girl aren’t also counted as featuring her');
  check(!["Sage's Stone", 'Magic Formula', 'Soul Servant', 'Magikuriboh', 'The Gaze of Timaeus'].some((n) => featuredNames.has(n)), 'cards that only name Dark Magician Girl in their text, without her in the artwork, aren’t on her page');
  check(featuredNames.size === 15, `Dark Magician Girl is in the artwork of 15 other cards (got ${featuredNames.size})`);
  check(['Token: Tea & Dark Magician Girl', 'Token: Yami Yugi & Magicians Combination'].every((n) => girl.data.cards.some((c) => c.feat && c.ctype === 'token' && c.name === n)), 'the Téa and Yami Yugi tokens showing Dark Magician Girl are featured on her page');
  check(girl.standard === 53 && girlModel.getTier('master').cards.length === 80 && girlModel.getTier('grand').cards.length === girl.total && girl.total > 80, `Dark Magician Girl tiers: ${girl.standard} / ${girlModel.getTier('master').cards.length} / ${girl.total}`);
  check(girlModel.defaultTier === 'grand' && girlModel.visibleTiers.length === 3, 'Dark Magician Girl opens on Grand Master, with all three tiers');
  check(!girl.data.cards[girl.data.thumb].feat, 'a character page’s picture is one of its own cards');
  const mewModel = buildView(byId.get('pokemon/characters/mew').data, { game: GAMES.pokemon });
  check(mewModel.visibleTiers.map((t) => t.id).join() === 'standard,master' && mewModel.defaultTier === 'master', 'pages with no featured cards still have just Standard and Master');
  check(setIndex.get(girl.data.sets[girl.data.cards.find((c) => c.feat).s].id).views.some((v) => v.id === girl.id), 'a featured card’s info panel links to the character');

  const sample = byId.get('pokemon/characters/mew');
  const sampleModel = buildView(sample.data, { game: GAMES.pokemon });
  const twoSets = sampleModel.cards.filter((c, i, all) => all.findIndex((x) => x.s === c.s) === i).slice(0, 2);
  const setId = sample.data.sets[twoSets[0].s].id;
  localStorage.setItem(`bt:v1:c:${setId}`, JSON.stringify({ v: 1, q: { 'not-in-this-view': 3 }, updated: 1 }));
  const backend = viewBackend(sampleModel);
  check(backend.keys.has(`bt:v1:c:${setId}`), 'a character page watches every set it uses');
  backend.save(new Map([[twoSets[0].id, 2]]), [twoSets[0].id]);
  const saved = JSON.parse(localStorage.getItem(`bt:v1:c:${setId}`)).q;
  check(saved[twoSets[0].c] === 2 && saved['not-in-this-view'] === 3, 'marking on a character page keeps the set’s other cards');
  check(backend.load()[twoSets[0].id] === 2, 'a character page reads what it saved');
  backend.save(new Map(), [twoSets[0].id]);
  check(!JSON.parse(localStorage.getItem(`bt:v1:c:${setId}`)).q[twoSets[0].c], 'unmarking on a character page removes the card from its set');
  localStorage.removeItem(`bt:v1:c:${setId}`);

  if (thirtyFull) {
    const { linkedBackend } = await import('../public/js/core/linked-backend.js');
    const mepKey = 'bt:v1:c:pokemon/me-black-star-promos';
    const ownKey = 'bt:v1:c:pokemon/30th-celebration';
    localStorage.setItem(mepKey, JSON.stringify({ v: 1, q: { '001': 2 }, updated: 1 }));
    const linked = linkedBackend(thirtyFull);
    check(linked.keys.has(mepKey) && linked.keys.has(ownKey) && linked.keys.has('bt:v1:c:pokemon/me-energy'), '30th Celebration watches the lists its linked cards belong to');
    const qty = new Map([['MEP_094', 1], ['m001', 3]]);
    linked.save(qty, ['MEP_094', 'm001']);
    const mep = JSON.parse(localStorage.getItem(mepKey));
    const ownRecord = JSON.parse(localStorage.getItem(ownKey));
    check(mep.q['094'] === 1 && mep.q['001'] === 2 && !ownRecord.q.MEP_094 && ownRecord.q.m001 === 3, 'marking MEP 094 on 30th Celebration saves it to ME Black Star Promos and keeps that list’s other cards');
    check(ownRecord.summary?.owned === 2 && ownRecord.summary.total === 288, `30th Celebration’s progress counts its linked cards (got ${JSON.stringify(ownRecord.summary)})`);
    check(linked.load().MEP_094 === 1 && linked.load().m001 === 3, '30th Celebration reads linked cards from their own list');
    linked.save(new Map([['m001', 3]]), ['MEP_094']);
    check(!JSON.parse(localStorage.getItem(mepKey)).q['094'], 'unmarking MEP 094 on 30th Celebration removes it from ME Black Star Promos');
    localStorage.removeItem(mepKey);
    localStorage.removeItem(ownKey);
  }

  const prices = viewPrices(sample.data, sampleModel);
  check(Object.keys(prices.cards).length > 0 && Object.keys(prices.cards).every((id) => sampleModel.cardById.has(id)), 'character page prices use its own card ids');

  const lines = twoSets.map((c) => ({ key: sample.data.sets[c.s].key, lines: [[c.x, 2]] }));
  for (const compress of [true, false]) {
    const code = await encodeViewShare({ name: ' Sam ', tier: 'standard', sets: lines }, { compress });
    const back = await decodeViewShare(code);
    check(back?.kind === 'view' && back.name === 'Sam' && back.tier === 'standard' && JSON.stringify(back.sets) === JSON.stringify(lines), `share link round trip (compress ${compress})`);
    check(/^[A-Za-z0-9_-]+$/.test(code), 'share link code is URL safe');
    const shared = sharedBackend(sampleModel, back).load();
    check(shared[twoSets[0].id] === 2 && shared[twoSets[1].id] === 2, 'a share link marks the right cards');
    check(await decodeList(code) === null && await decodeTrade(code) === null, 'a share link isn’t read as another kind of code');
  }
  check(await decodeViewShare('notacode') === null && await decodeViewShare('') === null, 'broken share links are rejected');
  const big = await encodeViewShare({ tier: 'master', sets: [{ key: 'MEG', lines: Array.from({ length: 16385 }, (_, i) => [i, 1]) }] }, { compress: false });
  check(await decodeViewShare(big) === null, 'share links with too many cards are rejected');
  check(sharedBackend(sampleModel, { tier: 'master', sets: [{ key: 'NOPE', lines: [[1, 1]] }] }).readOnly === true, 'a shared page can’t save');

  const file = backupFile([{ id: 'pokemon/151', counts: { '001': 1 }, tier: 'grand' }], { pinned: ['pokemon/characters/mew'] });
  check(file.pinned?.[0] === 'pokemon/characters/mew' && parseBackup(JSON.stringify(file)), 'Whole collection files carry pinned pages and still read');
  check(!backupFile([{ id: 'pokemon/151', counts: { '001': 1 } }], { pinned: [] }).pinned, 'a file with no pins leaves the field out');
  const { getPrefs, setPref } = await import('../public/js/core/storage.js');
  setPref('pinned', []);
  check(mergeBackupPins(JSON.stringify({ pinned: ['pokemon/characters/mew', 'javascript:alert(1)', 5] })) && JSON.stringify(getPrefs().pinned) === '["pokemon/characters/mew"]', 'importing a file adds valid pins and ignores anything else');
  check(!mergeBackupPins(JSON.stringify({ pinned: ['pokemon/characters/mew'] })) && !mergeBackupPins('not json'), 'importing pins twice changes nothing');
  setPref('pinned', []);

  for (const [setKey, index] of setIndex) {
    const known = await cardsOf(setKey);
    check(Object.keys(index.cards).every((id) => known.has(id)) && Object.values(index.cards).every((slots) => slots.every((slot) => index.views[slot])), `${setKey}: the card to character index is valid`);
  }

  const page = await viewPage(sample);
  check(page.includes('index, follow') && page.includes('Mew') && !page.includes('\u2014'), 'a large character page is indexed, and its text has no em dashes');
  const small = views.find((v) => !v.indexed);
  check(small && (await viewPage(small)).includes('content="noindex"'), 'a small character page is noindex');
  const shell = await viewShell('pokemon');
  check(shell.includes('id="dlg-view-share"') && shell.includes('id="collection"') && !shell.includes('{{'), 'the character page shell is complete');
  const browse = await viewBrowsePage('lorcana');
  check(browse.includes('characters/mickey-mouse/'), 'the browse page links to character pages');
  const toggleOf = (html) => /<nav class="seg browse-toggle"[^]*?<\/nav>/.exec(html)?.[0] || '';
  const setsPage = await gamePage('lorcana');
  check(/aria-current="page">Sets</.test(toggleOf(setsPage)) && !/aria-current="page">Characters</.test(toggleOf(setsPage)), 'a game page opens with Sets selected in the toggle');
  check(/aria-current="page">Characters</.test(toggleOf(browse)) && !/aria-current="page">Sets</.test(toggleOf(browse)), 'the browse page has Characters selected in the toggle');
  check(!setsPage.includes('home-scan" href="../lorcana/characters/"'), 'the toggle replaces the Browse by character button');
  check(!(await readFile(join(TEMPLATES, 'index.html'), 'utf8')).includes('id="pinned"') && (await readFile(join(TEMPLATES, 'game.html'), 'utf8')).includes('id="pinned"'), 'the root page has no Pinned row, and the game template does');
  const map = await sitemap();
  check(map.includes('pokemon/characters/mew/') && !map.includes(`${small.id}/`), 'the sitemap lists indexed character pages only');
  check(!map.includes('<lastmod>undefined') && /mew\/<\/loc>\s*<lastmod>2026-01-02</.test(await sitemap({ dates: new Map([['pokemon/characters/mew/', '2026-01-02']]) })), 'the sitemap dates a page only when its date is known');
  check(views.every((v) => !v.twin || v.kind !== 'artists') && (await viewPage(byId.get('yugioh/groups/exodia'))).includes('Exodia Archetype'), 'an archetype that shares its name with a character is labelled');
  const { contentHash, datePages, liveDates } = await import('./lib/page-dates.mjs');
  const dated = (price, text) => contentHash(`<title>A</title><body><!--daily--><p>Top ${price}</p><!--/daily--><p>${text} £${price}.00</p></body>`);
  check(dated(1, 'x') === dated(2, 'x') && dated(1, 'x') !== dated(1, 'y'), 'a price change leaves a page’s date alone, and a text change does not');
  const was = { a: ['1', '2026-01-02'], b: ['2', '2026-01-02'] };
  const now = datePages(new Map([['a', '1'], ['b', '3'], ['c', '4']]), was, '2026-02-03');
  check(now.a[1] === '2026-01-02' && now.b[1] === '2026-02-03' && now.c[1] === '2026-02-03', 'only new and changed pages get today’s date');
  check(datePages(new Map([['a', '1']]), null, '2026-02-03').a[1] === null, 'pages get no date when the live site can’t be read');
  const replies = (...list) => {
    const queue = [...list];
    return async () => {
      const next = queue.shift();
      if (!next) throw new Error('offline');
      return { status: next.status, ok: next.status === 200, json: async () => next.body };
    };
  };
  const datesFrom = (...list) => liveDates('https://example.test/', { get: replies(...list), waits: [1, 1] });
  check((await datesFrom({ status: 503 }, null, { status: 200, body: was }))?.a[1] === '2026-01-02', 'page dates survive a failed read of the live site');
  check(JSON.stringify(await datesFrom({ status: 404 })) === '{}' && await datesFrom({ status: 503 }, { status: 503 }, { status: 503 }) === null, 'a missing page dates file means a first run, and a site that stays down doesn’t');

  const { fullCount, tileHtml } = await import('../public/js/shared/tiles.js');
  const metaOf = (html) => /<p class="set-hero__meta">([^]*?)<\/p>/.exec(html)?.[1] || '';
  const catalogue = (await loadCatalog()).collections.filter((c) => c.total > 0);
  for (const c of catalogue) check(fullCount(c) === (c.linked ? await loadModel(c.id, { links: true }) : models.get(c.id))?.cards.length && fullCount(c) >= c.total, `${c.id}: its tile counts every card there is to collect`);
  const tiered = catalogue.find((c) => c.id === 'pokemon/delta-reign');
  const [standard, master, grand] = tiered.tiers.map((t) => t.count);
  const tieredPage = await collectionPage(tiered.id);
  check(tileHtml(tiered, null).includes(` · ${grand} cards<`) && metaOf(tieredPage).endsWith(` · ${grand} cards`), 'a set’s tile and heading count every card, variants included');
  check(tieredPage.includes(`The Delta Reign Master Set has <b>${master} cards</b>. Counting every card and variant on this checklist, the Grand Master Set has ${grand}. The Standard Set has ${standard} cards.`), 'the master set answer uses the same tier names as the tier picker');
  check(metaOf(page).includes(` · ${sample.total} cards · `) && (await viewBrowsePage('pokemon')).includes(`>Mew</span><span class="set-tile__meta">${sample.total} cards<`), 'a character’s tile and heading count every card, variants included');
  const single = views.find((v) => v.standard === 1 && v.kind === 'characters');
  check(!/<title>All 1 /.test(await viewPage(single)), 'a character with one card isn’t titled “All 1 cards”');
}

{
  const { sectionOrder } = await import('../public/js/core/model.js');
  const ids = ['main', 'reverse', 'secret'];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  check(same(sectionOrder(ids, null), ids) && same(sectionOrder(ids, 'main'), ids), 'no saved section order keeps set order');
  check(same(sectionOrder(ids, ['secret', 'main', 'reverse']), ['secret', 'main', 'reverse']), 'a saved section order is used');
  check(same(sectionOrder(ids, ['secret', 'gone', 'secret', 'main']), ['secret', 'main', 'reverse']), 'a saved section order drops unknown and repeated sections, and a missing one follows its set order neighbour');
  check(same(sectionOrder(['new', ...ids], ['secret', 'main', 'reverse']), ['new', 'secret', 'main', 'reverse']), 'a new first section goes to the top of a saved order');
  const thirtyModel = models.get('pokemon/30th-celebration');
  if (thirtyModel) {
    const saved = ['classic', 'main', 'secret'];
    check(same(thirtyModel.arrangeSections(thirtyModel.getTier('master').sections, saved).map((s) => s.id), saved), '30th Celebration: a saved section order arranges the Master tier');
    const jumps = thirtyModel.arrangeSections(thirtyModel.jumps, saved, (j) => j.section || j.id).map((j) => j.id);
    check(jumps.indexOf('classic') < jumps.indexOf('main') && jumps.indexOf('pikachu') === jumps.indexOf('main') + 1, '30th Celebration: jumps follow the section order, and Pikachu stays with the main set');
  }
}

{
  const { placeholderCards, placeholderPdf, cardSize, PER_SHEET } = await import('../public/js/core/placeholders.js');
  const { unprintable, cleanText, num, MM } = await import('../public/js/core/pdf.js');
  const bytesOf = (parts) => Buffer.concat(parts.map((p) => Buffer.from(p))).toString('latin1');
  const pdfReads = (pdf) => {
    const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(pdf)?.[1]);
    const head = /^xref\n0 (\d+)\n/.exec(pdf.slice(start));
    if (!pdf.startsWith('%PDF-1.4\n') || !head) return false;
    const entries = pdf.slice(start + head[0].length).split('\n').slice(1, Number(head[1]));
    return entries.length === Number(head[1]) - 1 && entries.every((line, i) => pdf.startsWith(`${i + 1} 0 obj\n`, Number(line.slice(0, 10))));
  };
  const sample = (game, id) => models.get(id) || [...models.values()].find((m) => m.game.id === game && m.cards.length > PER_SHEET);
  for (const [game, id] of [['pokemon', 'pokemon/151'], ['yugioh', 'yugioh/legend-of-blue-eyes-white-dragon'], ['lorcana', 'lorcana/azurite-sea']]) {
    const model = sample(game, id);
    if (!model) continue;
    const cards = placeholderCards(model, { tier: 'grand', which: 'every' });
    const { parts, sheets } = placeholderPdf({ game: model.game, cards, style: 'outline', title: model.name, heading: model.name });
    const pdf = bytesOf(parts);
    const [cw, ch] = cardSize(model.game);
    check(pdfReads(pdf), `${model.id}: the placeholder PDF’s cross-reference table points at every object`);
    check(sheets === Math.ceil(cards.length / PER_SHEET) && (pdf.match(/\/Type \/Page /g) || []).length === sheets, `${model.id}: ${cards.length} placeholders make ${Math.ceil(cards.length / PER_SHEET)} sheets (got ${sheets})`);
    check(pdf.includes('/MediaBox [0 0 595.28 841.89]'), `${model.id}: placeholder sheets are A4`);
    const cuts = [...(/\[3 2\] 0 d\n([^Q]*)Q\n/.exec(pdf)?.[1] || '').matchAll(/(\S+) (\S+) m (\S+) (\S+) l S/g)].map((m) => m.slice(1).map(Number));
    const spaced = (values, mm) => {
      const at = [...new Set(values)].sort((a, b) => a - b);
      return at.length === 4 && at.slice(1).every((v, i) => Math.abs(v - at[i] - mm * MM) < 0.05);
    };
    const across = spaced(cuts.filter(([x1, , x2]) => x1 === x2).map(([x1]) => x1), cw);
    const down = spaced(cuts.filter(([, y1, , y2]) => y1 === y2).map(([, y1]) => y1), ch);
    check(across && down && (pdf.match(/\/F4 10 Tf/g) || []).length >= 8, `${model.id}: placeholders are ${cw} × ${ch} mm, with dashed cut lines and scissors`);
    const picture = { key: 'check', bytes: new Uint8Array([255, 216, 255, 217]), width: 4, height: 5 };
    const pictured = bytesOf(placeholderPdf({ game: model.game, cards: cards.slice(0, 1), style: 'picture', images: new Map([[cards[0].card.id, picture]]), title: model.name, heading: model.name }).parts);
    check(pictured.includes(`q ${num(cw * MM)} 0 0 ${num(ch * MM)} `) && pictured.includes('/DCTDecode'), `${model.id}: a card picture fills its ${cw} × ${ch} mm placeholder`);
    const band = pictured.slice(pictured.indexOf(' Do Q\n'));
    check(pictured.includes(' Do Q\n') && band.includes('(PLACEHOLDER)') && band.includes('(NOT A REAL CARD)') && !pdf.includes('(NOT A REAL CARD)'), `${model.id}: every card picture is marked as a placeholder, over the picture`);
  }
  check(String(cardSize(GAMES.pokemon)) === '63,88' && (!GAMES.yugioh || String(cardSize(GAMES.yugioh)) === '59,86'), 'placeholders use each game’s card size');

  const pokemon = models.get('pokemon/151');
  if (pokemon) {
    for (const pockets of [4, 9, 12]) {
      const loose = placeholderCards(pokemon, { tier: 'master', which: 'every', pockets });
      const starts = loose.filter((p, i) => i && p.card.section !== loose[i - 1].card.section);
      check(starts.length && starts.every((p) => p.pocket === 1 && p.page === loose[loose.indexOf(p) - 1].page + 1), `placeholders: each section starts a new page with ${pockets} pockets`);
      const filled = placeholderCards(pokemon, { tier: 'master', which: 'every', pockets, fillGaps: true });
      check(filled.every((p, i) => p.page === 1 + Math.floor(i / pockets) && p.pocket === (i % pockets) + 1), `placeholders: Fill gaps runs the sections straight on with ${pockets} pockets`);
    }
    const every = placeholderCards(pokemon, { tier: 'master', which: 'every' });
    const owned = new Set(every.filter((_, i) => i % 3 === 0).map((p) => p.card.id));
    const missing = placeholderCards(pokemon, { tier: 'master', which: 'missing', owned: (card) => owned.has(card.id) });
    const where = new Map(every.map((p) => [p.card.id, `${p.page}/${p.pocket}`]));
    check(missing.length === every.length - owned.size && missing.every((p) => !owned.has(p.card.id) && where.get(p.card.id) === `${p.page}/${p.pocket}`), 'placeholders: Missing cards leaves out owned cards and keeps each card’s binder pocket');
    check(every.filter((p) => p.card.variant).every((p) => p.card.variantText), 'placeholders: reverse holos say so');
  }
  const thirty = models.get('pokemon/30th-celebration');
  if (thirty) {
    const ordered = placeholderCards(thirty, { tier: 'master', which: 'every', order: ['classic', 'main', 'secret'] });
    check(ordered[0]?.card.section === 'classic' && ordered[0].page === 1, '30th Celebration: placeholders follow a saved section order');
  }

  const unknown = new Map();
  const note = (where, text) => {
    for (const ch of unprintable(text)) if (!unknown.has(ch)) unknown.set(ch, where);
  };
  const empty = [];
  for (const [id, model] of models) {
    note(id, model.name);
    for (const card of model.cards) {
      for (const text of [card.name, card.numberText, card.rarityName, card.variantText]) note(`${id} ${card.id}`, text);
      if (!cleanText(card.name)) empty.push(`${id} ${card.id}`);
    }
  }
  for (const game of Object.values(GAMES)) note(game.id, game.disclaimer);
  check(!unknown.size, `placeholder PDFs can write every card name and number (add these to public/js/core/pdf.js): ${[...unknown].map(([ch, where]) => `${ch} U+${ch.codePointAt(0).toString(16).toUpperCase()} in ${where}`).join(', ')}`);
  check(!empty.length, `placeholder PDFs need something left of each card name: ${empty.slice(0, 6).join(', ')}`);
}

{
  const { wantsName, nameCandidates, sealedPrefixes, resolveExpansions, indexProducts, lineForCard, nameIndex, nameLines, sameCard, sharedProducts } = await import('./lib/wants.mjs');
  const { wantsBlocks, cardsIn, chunkLines, WANTS_LIMIT } = await import('../public/js/core/wants.js');
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  check(wantsName('Durant ex [Sudden Shearing | Vengeful Crush]') === 'Durant ex Sudden Shearing Vengeful Crush', 'Cardmarket wants: attacks lose their brackets and bars');
  check(wantsName('Lillie’s  Determination') === "Lillie's Determination", 'Cardmarket wants: curly apostrophes become straight and spaces collapse');
  check(same(nameCandidates('Astral Radiance (Trainer Gallery)'), ['Astral Radiance (Trainer Gallery)', 'Astral Radiance']) && nameCandidates('Machine Reactor Structure Deck').includes('Structure Deck: Machine Reactor'), 'Cardmarket wants: set name candidates drop a trailing bracket and turn Structure Decks around');
  const prefixes = sealedPrefixes(['2-Player Starter Deck Yuya & Declan', 'Surging Sparks Booster Box', 'Spirit Charmers (OCG)']);
  check(prefixes.get('2-player starter deck yuya & declan')?.text === '2-Player Starter Deck Yuya & Declan' && prefixes.get('surging sparks')?.text === 'Surging Sparks' && !prefixes.has('surging spark'), 'Cardmarket wants: sealed product names give expansion names at word boundaries');
  check(prefixes.get('spirit charmers')?.clean === false, 'Cardmarket wants: a name followed by a bracket isn’t taken as the whole expansion name');
  const retro = resolveExpansions({
    sets: [
      { id: 'y/rp1', name: 'Retro Pack', expansions: new Map([[9, 10]]) },
      { id: 'y/rp2', name: 'Retro Pack 2', expansions: new Map([[9, 90]]) },
    ],
    sealed: new Map([[9, ['Retro Pack 2 Booster', 'Retro Pack 2 (2025 Reprint) Booster']]]),
  });
  check(retro.get(9)?.set === 'y/rp2' && retro.get(9).name === 'Retro Pack 2', 'Cardmarket wants: a longer set name wins when it covers the same sealed products');

  const sets = [
    { id: 'y/lob', name: 'Legend of Blue Eyes White Dragon', expansions: new Map([[1, 10], [2, 10]]) },
    { id: 'y/lob25', name: 'Legend of Blue Eyes White Dragon (25th Anniversary Edition)', expansions: new Map([[1, 10], [2, 10]]) },
    { id: 'y/promo', name: 'Some Promos', expansions: new Map([[3, 5]]) },
    { id: 'y/fixed', name: 'Fixed Promos', expansions: new Map([[4, 5], [6, 1]]) },
  ];
  const sealed = new Map([[1, ['Legend of Blue Eyes White Dragon Booster']], [2, ['Legend of Blue-Eyes White Dragon 25th Anniversary Edition Booster Box']], [3, ['Other Thing Booster']]]);
  const resolved = resolveExpansions({ sets, sealed, overrides: { 'y/fixed': 'Fixed Promos’ Name' } });
  check(resolved.get(1)?.set === 'y/lob' && resolved.get(1).name === 'Legend of Blue Eyes White Dragon', 'Cardmarket wants: a full set name beats a reprint’s shortened name');
  check(!resolved.has(2) && !resolved.has(3) && !resolved.has(6), 'Cardmarket wants: expansions that match no set name stay unverified');
  check(resolved.get(4)?.name === "Fixed Promos' Name" && resolved.get(4).override, 'Cardmarket wants: an override names a set’s main expansion');
  const deluxe = resolveExpansions({
    sets: [
      { id: 'y/da', name: 'Duelist Alliance', expansions: new Map([[8, 100]]) },
      { id: 'y/da-deluxe', name: 'Duelist Alliance: Deluxe Edition', expansions: new Map([[8, 60]]) },
    ],
    sealed: new Map([[8, ['Duelist Alliance Booster', 'Duelist Alliance Booster Box', 'Duelist Alliance: Deluxe Edition']]]),
  });
  check(deluxe.get(8)?.set === 'y/da' && deluxe.get(8).name === 'Duelist Alliance', 'Cardmarket wants: the name most of an expansion’s sealed products start with wins over a longer one');

  const index = indexProducts([
    { idProduct: 10, name: 'Exeggcute [Precocious Evolution]', idExpansion: 7 },
    { idProduct: 11, name: 'Exeggcute [Precocious Evolution]', idExpansion: 7 },
    { idProduct: 12, name: 'Pikachu (Top Deck)', idExpansion: 7 },
    { idProduct: 13, name: 'Armaldo [Primal Veil | Blade Arms]', idExpansion: 7 },
  ]);
  const exps = new Map([[7, { name: 'Surging Sparks' }]]);
  check(lineForCard({ cm: 10, name: 'Exeggcute' }, index, exps) === 'Exeggcute Precocious Evolution (Surging Sparks)', 'Cardmarket wants: the first version of a card is pasted');
  check(lineForCard({ cm: 11, name: 'Exeggcute' }, index, exps) === null, 'Cardmarket wants: later versions of a card are added by hand');
  check(lineForCard({ cm: 12, name: 'Pikachu' }, index, exps) === null, 'Cardmarket wants: names with round brackets are added by hand');
  check(lineForCard({ cm: 13, name: 'Team Aqua’s Cacturne' }, index, exps) === null && sameCard('Basic Grass Energy', 'Grass Energy'), 'Cardmarket wants: a Cardmarket id that points at another card is ignored');
  check(lineForCard({ cm: 10, name: 'Exeggcute' }, index, new Map()) === null, 'Cardmarket wants: cards from unverified expansions are added by hand');
  check(sameCard('Tweedledee & Tweedledum - Strange Storytellers', 'Tweedle Dee & Tweedle Dum - Strange Storytellers') && sameCard('M Sceptile EX', 'MSceptile EX [Jagged Saber]') && !sameCard('Erika’s Gloom', 'Erika'), 'Cardmarket wants: names that differ only in spaces and punctuation are the same card');

  check(same([...sharedProducts([{ cm: 1 }, { cm: 1 }, { cm: 1, cmFoil: true }, { cm: 2 }, { cm: 3 }, { cm: 3, cmFoil: true }])], [1]), 'Cardmarket wants: two printings in a set with the same Cardmarket id are added by hand');

  const byName = nameIndex([{ idProduct: 1, name: 'Dark Magician', idExpansion: 5 }, { idProduct: 2, name: 'Dark Magician', idExpansion: 5 }, { idProduct: 3, name: 'Kuriboh', idExpansion: 5 }]);
  const ygo = nameLines([{ id: 'a', name: 'Dark Magician' }, { id: 'b', name: 'Kuriboh' }, { id: 'c', name: 'Kuriboh' }], byName, { id: 5, name: 'Legend of Blue Eyes White Dragon' });
  check(same(ygo, { a: 'Dark Magician (Legend of Blue Eyes White Dragon)' }), 'Cardmarket wants: Yu-Gi-Oh! cards are pasted by name, and names repeated in a set are added by hand');

  const game = { id: 'pokemon', name: 'Pokémon TCG', CARDMARKET: 'Pokemon' };
  const line = 'Exeggcute Precocious Evolution (Surging Sparks)';
  const blocks = wantsBlocks([
    {
      model: { id: 'pokemon/a', name: 'A', game },
      counts: { '002': 1 },
      tier: { cards: [
        { id: '001', name: 'Exeggcute', cm: 10 },
        { id: '001-rh', name: 'Exeggcute', cm: 10, cmFoil: true, variant: 'Reverse Holo' },
        { id: '192', name: 'Exeggcute', cm: 11 },
        { id: '002', name: 'Owned', cm: 14 },
        { id: '010', name: 'Twin', cm: 20 },
        { id: '011', name: 'Twin', cm: 20 },
        { id: 'X_5', name: 'Linked', link: { set: 'pokemon/b', id: '005' } },
      ] },
      lines: { '001': line, '001-rh': line, '010': 'Twin (S)', '011': 'Twin (S)', X_5: 'Linked (B)' },
    },
    { model: { id: 'pokemon/b', name: 'B', game }, counts: {}, tier: { cards: [{ id: '005', name: 'Linked' }] }, lines: { '005': 'Linked (B)' } },
  ]);
  const [pk] = blocks;
  check(blocks.length === 1 && pk.missing === 6, 'Cardmarket wants: owned cards are left out, and a linked card is counted once');
  check(same(pk.paste, [`1 ${line}`, '2 Twin (S)', '1 Linked (B)']) && cardsIn(pk.paste) === 4, 'Cardmarket wants: matching lines add up');
  check(same(pk.foil, [`1 ${line}`]) && pk.foilLabel === 'Reverse Holo', 'Cardmarket wants: reverse holos get their own list');
  check(pk.hand.length === 1 && pk.hand[0].href === 'https://www.cardmarket.com/en/Pokemon/Products?idProduct=11', 'Cardmarket wants: cards that can’t be pasted link straight to their Cardmarket page');
  const many = Array.from({ length: 203 }, (_, i) => `1 Card ${i} (Set)`);
  check(WANTS_LIMIT === 150 && same(chunkLines(many).map((p) => p.length), [150, 53]), 'Cardmarket wants: a list longer than a wants list holds (150 cards) is split into parts');
  check(same(chunkLines(['100 A (S)', '60 B (S)', '1 C (S)']), [['100 A (S)'], ['60 B (S)', '1 C (S)']]) && same(chunkLines([]), []), 'Cardmarket wants: parts are counted in cards, not lines');

  const broken = [];
  for (const [id, model] of models) {
    const data = await readJson(join(dataDir(id), 'cardmarket.json'));
    if (!data) continue;
    const known = (await loadRaw(id)).links?.length ? (await loadModel(id, { links: true })).cardById : model.cardById;
    const bad = !isDate(data.updated) || !data.lines || typeof data.lines !== 'object'
      || Object.entries(data.lines).some(([cardId, text]) => !known.has(cardId) || typeof text !== 'string' || !/^[^()\n]+ \([^()\n]+\)$/.test(text));
    if (bad) broken.push(id);
  }
  check(!broken.length, `cardmarket.json files have a date, real card ids and one “Name (Expansion)” line each (run npm run wants): ${broken.slice(0, 6).join(', ')}`);
}

console.log(failures ? `\n${failures} of ${checks} checks failed` : `All ${checks} checks passed (${models.size} collections)`);
process.exitCode = failures ? 1 : 0;
