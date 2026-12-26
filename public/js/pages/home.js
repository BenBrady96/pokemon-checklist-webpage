import { loadCatalog, entryById } from '../core/catalog.js';
import { fetchCollection, fetchPrices, fetchView } from '../core/collection.js';
import { viewThumb } from '../core/view.js';
import { progressOf } from '../view/progress.js';
import { normalize } from '../core/model.js';
import { asset } from '../core/paths.js';
import * as storage from '../core/storage.js';
import { initExport, openExport } from '../shared/export.js';
import { initWants, openWants } from '../shared/wants.js';
import { initImport, checkIncomingLink } from '../shared/import.js';
import { initDialogs, openDialog, toast, hideLoader } from '../shared/ui.js';
import { initPWA, initInstallBanner } from '../shared/pwa.js';
import { recordSnapshot } from '../core/history.js';
import { formatMoney, tierValues } from '../core/pricing.js';
import { collectionWorth, tierWorth } from '../core/worth.js';
import { initHeader, showWorth } from '../shared/header.js';
import { plural, formatAgo } from '../shared/format.js';
import { tileHtml, viewTileHtml } from '../shared/tiles.js';

const search = document.getElementById('set-search');
const continueSection = document.getElementById('continue');
const continueGrid = document.getElementById('continue-grid');
const noMatch = document.getElementById('no-match');
const pinnedSection = document.getElementById('pinned');
const pinnedGrid = document.getElementById('pinned-grid');
const continueMore = document.getElementById('continue-more');
const browseToggle = document.querySelector('[data-browse-toggle]');
const browsePages = new Map();
const pageKey = (url) => {
  const { origin, pathname } = new URL(url);
  return `${origin}${pathname.replace(/index\.html$/, '')}`;
};
let shownBrowsePage = pageKey(location.href);
let browseRun = 0;
const CONTINUE_CAP = 12;
let continueOpen = false;
let pinnedRun = 0;
const isRoot = !document.getElementById('catalog');
let catalog = { games: [], collections: [] };

const tilesFor = (id) => document.querySelectorAll(`.set-tile[data-id="${CSS.escape(id)}"]`);
const summaryTried = new Set();
const worthById = new Map();
const setValues = new Map();
let worthRun = 0;

function setValueOf(c) {
  if (!setValues.has(c.id) && !isRoot) {
    let value = null;
    try {
      value = JSON.parse(tilesFor(c.id)[0]?.dataset.values || 'null');
    } catch {}
    setValues.set(c.id, value);
  }
  return setValues.get(c.id) || null;
}

async function loadRootValues(ids) {
  const missing = ids.filter((id) => !setValues.has(id));
  if (!missing.length) return;
  await Promise.all(missing.map(async (id) => {
    try {
      const [model, prices] = await Promise.all([fetchCollection(id, { links: true }), fetchPrices(id)]);
      setValues.set(id, tierValues(model, prices));
    } catch {
      setValues.set(id, null);
    }
  }));
  paintValues();
}

const chosenTier = (c) => storage.getPrefs().tiers[c.id] || c.defaultTier;

function valueText(c) {
  const { currency } = storage.getPrefs();
  const value = setValueOf(c);
  const total = value?.tiers[chosenTier(c)];
  const whole = total == null ? '' : formatMoney(total, { currency, rates: value.rates, short: true, approx: true });
  const worth = worthById.get(c.id);
  if (!worth?.loaded || !worth.unique) return whole;
  const mine = formatMoney(worth.tierUsd, { currency, rates: worth.rates, short: true });
  return whole ? `${mine} of ${whole}` : mine;
}

function paintValues() {
  for (const c of catalog.collections) {
    const text = valueText(c);
    for (const tile of tilesFor(c.id)) {
      const box = tile.querySelector('.set-tile__value');
      if (!box) continue;
      box.textContent = text;
      box.hidden = !text;
    }
  }
}

async function withTierWorth(worth) {
  const c = entryById(catalog, worth.id);
  const tier = chosenTier(c);
  const summary = storage.readRecord(c.id)?.summary;
  const allInTier = !c.linked && summaryIsCurrent(c, summary) && summary.tier === tier && summary.owned === worth.unique;
  try {
    return { ...worth, tierUsd: allInTier ? worth.once : await tierWorth(c.id, tier) };
  } catch {
    return { ...worth, loaded: false };
  }
}

async function refreshWorth() {
  if (!catalog.collections.length) return;
  const run = ++worthRun;
  const ids = storage.storedCollections().map(({ id }) => id).filter((id) => entryById(catalog, id));
  const worth = await collectionWorth(ids);
  if (run !== worthRun) return;
  if (worth.loaded) recordSnapshot(worth);
  showWorth(worth);
  const sets = await Promise.all(worth.sets.map(withTierWorth));
  if (run !== worthRun) return;
  worthById.clear();
  for (const s of sets) worthById.set(s.id, s);
  paintValues();
}

const summaryIsCurrent = (c, summary) => Boolean(summary) && c.tiers.some((t) => t.id === summary.tier && t.count === summary.total);
const collected = ({ record }) => (record.summary?.total ? record.summary.owned / record.summary.total : 0);
const cardsOwned = ({ record }) => record.summary?.owned ?? Object.keys(record.q).length;

async function refreshSummaries(ids) {
  for (const id of ids) summaryTried.add(id);
  const results = await Promise.allSettled(ids.map(async (id) => storage.refreshSummary(id, await fetchCollection(id, { links: true }))));
  if (results.some((r) => r.value)) showProgress();
}

function capContinue() {
  if (!continueMore) return;
  const tiles = [...continueGrid.children];
  tiles.forEach((tile, i) => {
    tile.hidden = !continueOpen && i >= CONTINUE_CAP;
  });
  continueMore.hidden = continueOpen || tiles.length <= CONTINUE_CAP;
  continueMore.textContent = `Show all ${tiles.length}`;
}

async function showPinned() {
  if (!pinnedGrid) return;
  const run = ++pinnedRun;
  if (!shownBrowsePage.endsWith('/characters/')) {
    pinnedGrid.replaceChildren();
    pinnedSection.hidden = true;
    return;
  }
  const game = document.body.dataset.game;
  const pins = storage.getPrefs().pinned.filter((id) => id.startsWith(`${game}/`));
  const tiles = await Promise.all(pins.map(async (id) => {
    try {
      const raw = await fetchView(id);
      return viewTileHtml({
        href: asset(`${id}/`), name: raw.name, thumb: viewThumb(raw, asset), meta: `${raw.sets.length} ${raw.sets.length === 1 ? 'set' : 'sets'}`, progress: progressOf(raw),
      });
    } catch {
      return '';
    }
  }));
  if (run !== pinnedRun) return;
  pinnedGrid.innerHTML = tiles.join('');
  pinnedSection.hidden = Boolean(search?.value.trim()) || !pinnedGrid.children.length;
}

function paintGames(stored) {
  for (const button of document.querySelectorAll('.game-btn[data-game]')) {
    const n = stored.filter(({ id }) => entryById(catalog, id)?.game === button.dataset.game).length;
    const mine = button.querySelector('.game-btn__mine');
    if (!mine) continue;
    mine.textContent = n ? `You’ve started ${plural(n, 'set', 'sets')}` : '';
    mine.hidden = !n;
  }
}

function showProgress() {
  const stored = storage.storedCollections()
    .filter(({ id }) => entryById(catalog, id))
    .sort((a, b) => cardsOwned(b) - cardsOwned(a) || collected(b) - collected(a));
  if (isRoot) {
    continueGrid.innerHTML = stored.map(({ id }) => tileHtml(entryById(catalog, id), null, { base: asset('') })).join('');
    paintGames(stored);
  }
  const stale = [];
  for (const c of catalog.collections) {
    const summary = storage.readRecord(c.id)?.summary;
    const owned = Object.keys(storage.readCounts(c.id)).length;
    if (owned && !summaryTried.has(c.id) && (c.linked || !summaryIsCurrent(c, summary))) stale.push(c.id);
    for (const tile of tilesFor(c.id)) {
      const progress = tile.querySelector('.set-tile__progress');
      progress.classList.toggle('has-cards', Boolean(owned));
      if (!owned) continue;
      const total = summary?.total;
      const count = summary ? summary.owned : owned;
      tile.querySelector('.set-tile__count').textContent = total ? `${count}/${total}` : `${plural(owned, 'card', 'cards')}`;
      const bar = tile.querySelector('.bar');
      bar.hidden = !total;
      bar.firstElementChild.style.setProperty('--p', total ? count / total : 0);
      tile.classList.toggle('is-complete', Boolean(total) && count === total);
    }
  }
  if (!isRoot) {
    continueGrid.replaceChildren(...stored.map(({ id }) => {
      const tile = document.querySelector(`#catalog .set-tile[data-id="${CSS.escape(id)}"]`);
      return tile ? tile.cloneNode(true) : null;
    }).filter(Boolean));
  }
  capContinue();
  showPinned();
  continueSection.hidden = !continueGrid.children.length;
  paintValues();
  refreshWorth();
  if (isRoot) loadRootValues(stored.map(({ id }) => id));
  if (stale.length) refreshSummaries(stale);
}

function absoluteLinks(root, base) {
  for (const link of root.querySelectorAll('a[href], link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="manifest"]')) {
    const href = link.getAttribute('href');
    if (!href.startsWith('#')) link.setAttribute('href', new URL(href, base).href);
  }
  for (const img of root.querySelectorAll('img[src]')) img.setAttribute('src', new URL(img.getAttribute('src'), base).href);
}

function readBrowsePage(doc) {
  const input = doc.getElementById('set-search');
  return {
    title: doc.title,
    description: doc.querySelector('meta[name="description"]').getAttribute('content'),
    canonical: doc.querySelector('link[rel="canonical"]').getAttribute('href'),
    heroTitle: doc.querySelector('.home-hero__title').innerHTML,
    heroText: doc.querySelector('.home-hero__text').textContent,
    placeholder: input.getAttribute('placeholder'),
    label: input.getAttribute('aria-label'),
    noMatch: doc.getElementById('no-match').firstChild.textContent,
    catalog: doc.getElementById('catalog'),
    about: doc.querySelector('.about'),
  };
}

async function loadBrowsePage(url) {
  const key = pageKey(url);
  if (browsePages.has(key)) return browsePages.get(key);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
  absoluteLinks(doc, url);
  const page = readBrowsePage(doc);
  browsePages.set(key, page);
  return page;
}

async function showBrowsePage(url, { push = true } = {}) {
  const run = ++browseRun;
  if (!browsePages.size) {
    absoluteLinks(document, location.href);
    browsePages.set(pageKey(location.href), readBrowsePage(document));
  }
  const page = await loadBrowsePage(url);
  if (run !== browseRun) return;
  document.getElementById('catalog').replaceWith(page.catalog);
  document.querySelector('.about').replaceWith(page.about);
  document.title = page.title;
  document.querySelector('meta[name="description"]').setAttribute('content', page.description);
  document.querySelector('link[rel="canonical"]').setAttribute('href', page.canonical);
  document.querySelector('.home-hero__title').innerHTML = page.heroTitle;
  document.querySelector('.home-hero__text').textContent = page.heroText;
  search.setAttribute('placeholder', page.placeholder);
  search.setAttribute('aria-label', page.label);
  noMatch.firstChild.textContent = page.noMatch;
  shownBrowsePage = pageKey(url);
  for (const link of browseToggle.querySelectorAll('a')) {
    if (pageKey(link.href) === shownBrowsePage) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (push) history.pushState(null, '', url);
  showProgress();
  filterSets();
}

function filterSets() {
  const tokens = normalize(search.value).split(/\s+/).filter(Boolean);
  let shown = 0;
  for (const tile of document.querySelectorAll('#catalog .set-tile')) {
    const c = entryById(catalog, tile.dataset.id);
    const words = c ? `${c.name} ${c.code || ''} ${c.series || ''} ${c.slug.replace(/-/g, ' ')}` : tile.dataset.search || '';
    const text = ` ${normalize(words)} `;
    const ok = tokens.every((t) => text.includes(` ${t}`) || text.includes(t));
    tile.hidden = !ok;
    if (ok) shown++;
  }
  for (const group of document.querySelectorAll('#catalog [data-series], #catalog .home-game')) {
    group.hidden = !group.querySelector('.set-tile:not([hidden])');
  }
  for (const series of document.querySelectorAll('#catalog details[data-series]')) {
    series.open = tokens.length ? !series.hidden : series.hasAttribute('data-open');
  }
  for (const sub of document.querySelectorAll('#catalog .home-series__sub')) {
    sub.hidden = !sub.nextElementSibling?.querySelector('.set-tile:not([hidden])');
  }
  continueSection.hidden = Boolean(tokens.length) || !continueGrid.children.length;
  if (pinnedSection) pinnedSection.hidden = Boolean(tokens.length) || !pinnedGrid.children.length;
  noMatch.hidden = shown > 0;
  noMatch.querySelector('span').textContent = search.value.trim();
}

function openScanner() {
  import('../scan/scan.js').then(
    (m) => m.openScanner({ game: document.body.dataset.game || null, onSaved: showProgress }),
    () => toast('Couldn’t load the scanner. Check your connection and try again.'),
  );
}

function paintLastBackup() {
  const last = storage.getPrefs().lastBackup;
  for (const el of document.querySelectorAll('[data-last-backup]')) {
    el.textContent = last ? `Last backup ${formatAgo(last)}` : 'A set or your whole collection, as a link, code, QR code or file';
  }
}

function openNamed(name) {
  if (name === 'scan') return openScanner();
  if (name === 'export') return openExport();
  if (name === 'wants') return openWants();
  const dlg = document.getElementById(`dlg-${name}`);
  if (!dlg) return;
  if (name === 'menu') paintLastBackup();
  openDialog(dlg);
}

function wire() {
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-open]');
    if (t) openNamed(t.dataset.open);
  });
  storage.onPrefChange((key) => {
    if (key === 'currency') paintValues();
    if (key === 'lastBackup') paintLastBackup();
  });
  continueMore?.addEventListener('click', () => {
    continueOpen = true;
    capContinue();
  });
  browseToggle?.addEventListener('click', (e) => {
    const link = e.target.closest('a');
    if (!link || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (link.getAttribute('aria-current') === 'page') return;
    const { href } = link;
    showBrowsePage(href).catch(() => {
      location.href = href;
    });
  });
  window.addEventListener('popstate', () => {
    if (!browseToggle || pageKey(location.href) === shownBrowsePage) return;
    showBrowsePage(location.href, { push: false }).catch(() => location.reload());
  });
  search?.addEventListener('input', filterSets);
  search?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      search.value = '';
      filterSets();
    } else if (e.key === 'Enter') {
      document.querySelector('#catalog .set-tile:not([hidden])')?.focus();
    }
  });
  window.addEventListener('hashchange', checkIncomingLink);
  window.addEventListener('storage', (e) => {
    if (storage.isCollectionKey(e.key)) showProgress();
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) showProgress();
  });
}

async function init() {
  initDialogs();
  initHeader();
  paintLastBackup();
  wire();
  if (!storage.isStorageOk()) document.getElementById('storage-banner').hidden = false;
  initInstallBanner();
  initExport();
  initWants();
  initImport({ refresh: showProgress });
  try {
    catalog = await loadCatalog();
  } catch {
  }
  showProgress();
  hideLoader();
  if (search?.value) filterSets();
  if (new URLSearchParams(location.search).has('offline')) {
    history.replaceState(null, '', location.pathname + location.hash);
    toast('You’re offline, and that set isn’t saved on this device yet. Sets you’ve opened before still work.', { timeout: 8000 });
  }
  checkIncomingLink();
  initPWA();
}

init();
