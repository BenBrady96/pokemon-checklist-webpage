import { join } from 'node:path';
import { COMING_SOON, dataDir, loadModel, loadRaw, selectEntries } from './lib/collections.mjs';
import { normalize } from '../public/js/core/model.js';
import { CATEGORY, lastUpdated, loadPrices, loadProducts, productNumber } from './lib/tcgcsv.mjs';
import { loadPriceGuide, priceFrom } from './lib/cardmarket.mjs';
import { args, download, mapLimit, readJson, writeJson } from './lib/util.mjs';

const FX_SOURCE = 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=GBP,EUR';
const MIN_SHARE = 0.7;

async function savedRates() {
  const files = await mapLimit(selectEntries(), 16, (entry) => readJson(join(dataDir(entry.id), 'prices.json')));
  const [newest] = files.filter((f) => f?.gbpPerUsd > 0 && f.eurPerUsd > 0).sort((a, b) => b.updated.localeCompare(a.updated));
  if (!newest) throw new Error('No USD to GBP and EUR exchange rates available');
  console.warn(`Using the exchange rates saved with the prices from ${newest.updated}`);
  return { gbp: newest.gbpPerUsd, eur: newest.eurPerUsd };
}

async function exchangeRates() {
  try {
    const { rates } = await download(FX_SOURCE, { type: 'json' });
    if (rates?.GBP > 0 && rates?.EUR > 0) return { gbp: rates.GBP, eur: rates.EUR };
  } catch (err) {
    console.warn(`  ${err.message}`);
  }
  return savedRates();
}

const fx = (rate) => Number(rate.toFixed(5));

const groupCache = new Map();
function loadGroup(id, game) {
  const category = CATEGORY[game];
  const key = `${category}/${id}`;
  if (!groupCache.has(key)) {
    groupCache.set(key, Promise.all([loadProducts(id, { refresh: true, category }), loadPrices(id, { category })]).then(([products, prices]) => ({ products, prices })));
  }
  return groupCache.get(key);
}

const firstWord = (s) => normalize(s).split(/[^a-z0-9]+/).find(Boolean);
const only = (list) => (list.length === 1 ? list[0].productId : null);
const helpers = { number: productNumber, firstWord, only };

function editionPrice(rows, productId, editions) {
  const mine = rows.filter((p) => p.productId === productId);
  const ed = {};
  for (const e of editions) {
    const value = mine.find((p) => p.subTypeName === e.sub)?.marketPrice;
    if (value != null) ed[e.id] = value;
  }
  const values = Object.values(ed);
  if (!values.length) {
    const row = priceRow(rows, productId);
    const lows = mine.map((p) => p.lowPrice).filter((v) => v != null);
    return { usd: row?.marketPrice ?? null, from: row?.marketPrice == null && lows.length ? Math.min(...lows) : null };
  }
  return { usd: Math.min(...values), ed: values.length > 1 ? ed : null };
}

function priceRow(rows, productId, sub) {
  const mine = rows.filter((p) => p.productId === productId);
  if (sub) return mine.find((p) => p.subTypeName === sub);
  return mine.find((p) => p.subTypeName === 'Holofoil')
    || mine.find((p) => p.subTypeName === 'Normal')
    || mine.find((p) => p.subTypeName !== 'Reverse Holofoil' && p.marketPrice != null)
    || mine[0];
}

async function priceCollection(entry, { updated, rates, guide }) {
  const raw = await loadRaw(entry.id);
  if (!raw) return;
  const model = await loadModel(entry.id, { raw, links: true });
  const { curated } = entry;
  const groupIds = curated
    ? curated.tcgplayerGroups
    : Object.fromEntries([...new Set([...entry.tcgplayer, ...model.cards.map((c) => c.grp).filter(Boolean)])].map((id) => [id, id]));
  const groups = Object.fromEntries(await Promise.all(Object.entries(groupIds).map(async ([key, id]) => [key, await loadGroup(id, entry.game)])));
  const rows = Object.values(groups).flatMap((g) => g.prices);

  const file = join(dataDir(entry.id), 'prices.json');
  const previous = await readJson(file);
  const cards = {};
  const unmatched = [];
  const editions = model.game.EDITIONS;
  let priced = 0;
  let fromCardmarket = 0;
  for (const card of model.cards) {
    const tcg = curated ? curated.productFor(card, groups, helpers) : card.tcg;
    const price = {};
    if (!tcg) unmatched.push(card.id);
    else if (editions) {
      const found = editionPrice(rows, tcg, editions);
      Object.assign(price, { tcg, usd: found.usd });
      if (found.ed) price.ed = found.ed;
      if (found.from != null) price.from = found.from;
    } else {
      const row = priceRow(rows, tcg, card.sub);
      Object.assign(price, { tcg, usd: row?.marketPrice ?? null });
      if (price.usd == null && row?.lowPrice != null) price.from = row.lowPrice;
    }
    if (card.cm) {
      const kept = previous?.cards[card.id];
      const eur = guide ? priceFrom(guide.rows.get(card.cm), { foil: card.cmFoil }) : kept?.cm === card.cm ? kept.eur ?? null : null;
      if (eur != null) {
        Object.assign(price, { cm: card.cm, eur });
        fromCardmarket++;
      }
    }
    if (!Object.keys(price).length) continue;
    if (price.usd != null || price.eur != null) priced++;
    cards[card.id] = price;
  }

  const fxRates = { gbpPerUsd: fx(rates.gbp), eurPerUsd: fx(rates.eur) };
  const previousPriced = previous ? Object.values(previous.cards).filter((p) => p.usd != null || p.eur != null).length : 0;
  if (priced < model.cards.length * MIN_SHARE && previousPriced > priced) {
    console.warn(`${entry.id}: only ${priced} of ${model.cards.length} cards priced; keeping the previous prices (${previousPriced} priced)`);
    await writeJson(file, { updated: previous.updated, ...(previous.cmUpdated ? { cmUpdated: previous.cmUpdated } : {}), ...fxRates, cards: previous.cards }, { lines: ['cards'] });
    return;
  }
  const cmUpdated = fromCardmarket ? guide?.updated || previous?.cmUpdated : null;
  await writeJson(file, { updated, ...(cmUpdated ? { cmUpdated } : {}), ...fxRates, cards }, { lines: ['cards'] });
  console.log(`${entry.id}: ${priced} of ${model.cards.length} priced${fromCardmarket ? `, ${fromCardmarket} from Cardmarket` : ''}${unmatched.length ? `, ${unmatched.length} not on TCGplayer` : ''}`);
}

async function priceSealed(entry, { updated, rates }) {
  const ids = [...new Set([...entry.tcgplayer, ...(entry.guide.productGroups || [])])];
  const groups = await Promise.all(ids.map((id) => loadGroup(id, entry.game)));
  const rows = groups.flatMap((g) => g.prices);
  const products = {};
  let priced = 0;
  for (const { tcg } of entry.guide.products) {
    const row = priceRow(rows, tcg);
    const price = { usd: row?.marketPrice ?? null };
    if (price.usd == null && row?.lowPrice != null) price.from = row.lowPrice;
    if (price.usd != null || price.from != null) priced++;
    products[tcg] = price;
  }
  const file = join(dataDir(entry.id), 'sealed.json');
  const previous = await readJson(file);
  if (!priced && previous) {
    console.warn(`${entry.id}: no sealed product prices; keeping the previous ones`);
    return;
  }
  await writeJson(file, { updated, gbpPerUsd: fx(rates.gbp), eurPerUsd: fx(rates.eur), products }, { lines: ['products'] });
  console.log(`${entry.id}: ${priced} of ${entry.guide.products.length} sealed products priced`);
}

const [updated, rates] = await Promise.all([lastUpdated(), exchangeRates()]);
const day = updated.slice(0, 10);
console.log(`Prices from ${updated}, $1 = £${rates.gbp.toFixed(4)} = €${rates.eur.toFixed(4)}`);
const opts = args();
const entries = selectEntries(opts.list('only'), opts.get('game'));
const picked = (e) => entries.includes(e) || (!opts.list('only').length && (!opts.get('game') || e.game === opts.get('game')));
const guides = new Map(await Promise.all([...new Set(entries.map((e) => e.game))].map(async (game) => {
  try {
    const guide = await loadPriceGuide(game);
    if (guide) console.log(`Cardmarket ${game} prices from ${guide.updated}, ${guide.rows.size} products`);
    return [game, guide];
  } catch (err) {
    process.exitCode = 1;
    console.warn(`Cardmarket ${game}: ${err.message}; keeping the previous Cardmarket prices`);
    return [game, null];
  }
})));
let failed = 0;
await mapLimit(entries, 4, async (entry) => {
  try {
    await priceCollection(entry, { updated: day, rates, guide: guides.get(entry.game) });
  } catch (err) {
    failed++;
    console.error(`${entry.id}: ${err.message}`);
  }
});
for (const entry of [...entries.filter((e) => e.guide), ...COMING_SOON.filter(picked)].filter((e) => e.guide.products.length)) {
  try {
    await priceSealed(entry, { updated: day, rates });
  } catch (err) {
    process.exitCode = 1;
    console.error(`${entry.id} sealed products: ${err.message}`);
  }
}
if (failed === entries.length) throw new Error('No prices could be downloaded');
if (failed) process.exitCode = 1;
