import { COLLECTION } from '../core/collection.js';
import { normalize } from '../core/model.js';
import * as store from './store.js';
import * as storage from '../core/storage.js';
import {
  refs, buildCards, updateCard, updatePrices, mount, applyVisibility, updateSectionCounts, updateImageSources, rarityIconById,
} from './render.js';
import { initGestures } from './gestures.js';
import { initViewer } from './viewer.js';
import { initInfo } from './info.js';
import { compute, percent, renderStats, missingText, duplicatesText } from './stats.js';
import { initQuickAdd } from './quickadd.js';
import { initOrder } from './order.js';
import { initExport, openExport } from '../shared/export.js';
import { initWants, openWants } from '../shared/wants.js';
import { initImport, checkIncomingLink } from '../shared/import.js';
import { celebrate } from '../shared/confetti.js';
import { initPWA, initInstallBanner, offlineSupported, countSavedImages, saveImagesOffline } from '../shared/pwa.js';
import { setCurrency, formatPrice, hasPrices } from '../core/pricing.js';
import { initHeader, refreshWorth } from '../shared/header.js';
import { initListShare, prepareListShare } from '../trade/list-share.js';
import {
  initDialogs, openDialog, closeDialog, openDialogs, toast, announce, confirmAction, copyText, reducedMotion,
} from '../shared/ui.js';
import { formatAgo } from '../shared/format.js';

const viewChrome = COLLECTION.isView ? await import('../view/chrome.js') : null;

const html = document.documentElement;
const root = document.getElementById('collection');
const topbar = document.getElementById('topbar');
const appbar = document.getElementById('appbar');
const toolbar = document.querySelector('.toolbar');
const mobileSearch = document.getElementById('mobile-search');
const jumpbar = document.getElementById('jumpbar');
const tierPicker = document.getElementById('tier-picker');
const refreshChip = document.getElementById('refresh-chip');
const emptyState = document.getElementById('empty-state');
const bottombar = document.querySelector('.bottombar');

const DIALOGS = {
  filters: 'dlg-filters', menu: 'dlg-menu', stats: 'dlg-stats',
  quickadd: 'dlg-quickadd', help: 'dlg-help', import: 'dlg-import', list: 'dlg-list', 'view-share': 'dlg-view-share',
  order: 'dlg-order',
};
const RANGE_JUMPS = COLLECTION.jumps.filter((j) => j.from && j.to);

const desktopQuery = matchMedia('(min-width: 900px)');
const isDesktop = () => desktopQuery.matches;
const isTouch = matchMedia('(pointer: coarse)').matches;

const filters = { status: 'all', rarities: new Set(), sections: new Set(), ctypes: new Set(), tokens: [] };
const toggleSet = (kind) => ({ rarity: filters.rarities, section: filters.sections, ctype: filters.ctypes })[kind];
let gestures;
let viewer;
let info;
let order;
let completedGroups = null;
let celebrateNext = false;

function matches(card) {
  if (!COLLECTION.inTier(card, store.getPrefs().tier)) return false;
  const q = store.getQty(card.id);
  if (filters.status === 'owned' && !q) return false;
  if (filters.status === 'missing' && q) return false;
  if (filters.status === 'dupes' && q < 2) return false;
  if (filters.rarities.size && !filters.rarities.has(card.rarity)) return false;
  if (filters.sections.size && !filters.sections.has(card.section)) return false;
  if (filters.ctypes.size && !filters.ctypes.has(card.ctype)) return false;
  return filters.tokens.every((t) => card.search.includes(` ${t}`));
}

function shownIds() {
  return [...root.querySelectorAll('.card:not([hidden]):not(.is-dim)')].map((li) => li.dataset.id);
}

function applyFilters() {
  const binder = store.getPrefs().view === 'binder';
  const shown = applyVisibility(root, matches, { dimOnly: binder });
  emptyState.hidden = binder || shown > 0;
  refreshChip.hidden = true;
  for (const el of document.querySelectorAll('[data-filter-result]')) {
    el.textContent = `Show ${shown} card${shown === 1 ? '' : 's'}`;
  }
  gestures?.resetRoving();
}

const activeFilterCount = () => (filters.status !== 'all' ? 1 : 0) + filters.rarities.size + filters.sections.size + filters.ctypes.size;

function filtersChanged() {
  applyFilters();
  syncControls();
  requestAnimationFrame(() => updateImageSources(root));
}

function clearFilters() {
  filters.status = 'all';
  filters.rarities.clear();
  filters.sections.clear();
  filters.ctypes.clear();
  filters.tokens = [];
  for (const input of document.querySelectorAll('[data-search]')) input.value = '';
  filtersChanged();
}

function setQuery(text) {
  filters.tokens = normalize(text).split(/\s+/).filter(Boolean);
  applyFilters();
  syncControls();
  const top = root.getBoundingClientRect().top + window.scrollY - stickyTop() - 8;
  if (window.scrollY > top) window.scrollTo({ top: Math.max(0, top) });
  requestAnimationFrame(() => updateImageSources(root));
}

let staleQueued = false;
function queueStaleCheck() {
  if (staleQueued) return;
  staleQueued = true;
  requestAnimationFrame(() => {
    staleQueued = false;
    if (gestures.isPainting()) return;
    if (store.getPrefs().view === 'binder') {
      applyFilters();
      return;
    }
    if (filters.status === 'all') return;
    let stale = 0;
    for (const r of refs.values()) if (!r.li.hidden && !matches(r.card)) stale++;
    refreshChip.hidden = !stale;
    refreshChip.querySelector('span').textContent = `${stale} card${stale === 1 ? '' : 's'} changed · Update list`;
  });
}

function applyPrefs() {
  const p = store.getPrefs();
  setCurrency(p.currency);
  html.dataset.view = p.view;
  html.dataset.size = p.size;
  html.dataset.mode = p.mode;
  html.dataset.dim = p.dim ? 'on' : 'off';
  syncControls();
}

function syncControls() {
  const p = store.getPrefs();
  for (const b of document.querySelectorAll('[data-pref][data-value]')) {
    b.setAttribute('aria-pressed', String(String(p[b.dataset.pref]) === b.dataset.value));
  }
  for (const b of document.querySelectorAll('[data-pref-toggle]')) {
    b.setAttribute(b.getAttribute('role') === 'switch' ? 'aria-checked' : 'aria-pressed', String(Boolean(p[b.dataset.prefToggle])));
  }
  for (const s of document.querySelectorAll('[data-pref-select]')) s.value = p[s.dataset.prefSelect];
  for (const b of document.querySelectorAll('[data-filter="status"]')) {
    b.setAttribute('aria-pressed', String(b.dataset.value === filters.status));
  }
  for (const b of document.querySelectorAll('[data-filter-toggle]')) {
    b.setAttribute('aria-pressed', String(toggleSet(b.dataset.filterToggle).has(b.dataset.value)));
  }
  const modeBtn = document.querySelector('.bottombar__mode');
  modeBtn.dataset.mode = p.mode;
  modeBtn.querySelector('use').setAttribute('href', p.mode === 'count' ? '#i-mode-count' : '#i-mode-check');
  modeBtn.querySelector('[data-mode-label]').textContent = p.mode === 'count' ? 'Count' : 'Check';
  modeBtn.setAttribute('aria-label', `Tap mode: ${p.mode === 'count' ? 'count copies' : 'check off'}. Switch mode`);
  const n = activeFilterCount();
  for (const el of document.querySelectorAll('[data-filter-count]')) {
    el.hidden = !n;
    el.textContent = n;
  }
}

store.onPrefChange((key) => {
  applyPrefs();
  if (key === 'tier') changeTier();
  else if (key === 'view' || key === 'sort' || key === 'pockets' || key === 'fillGaps') remount(true);
  else if (key === 'sectionOrders') {
    arrangeJumpbar();
    remount(true);
  }
  else if (key === 'currency') {
    updatePrices();
    queueStats();
  }
  else if (key === 'size') requestAnimationFrame(() => updateImageSources(root));
  if (key === 'mode') {
    const count = store.getPrefs().mode === 'count';
    toast(count ? 'Count mode: each tap adds a copy. Use − to remove one.' : 'Check mode: tap to mark cards owned.', {
      icon: count ? 'i-mode-count' : 'i-mode-check',
      timeout: 3200,
    });
  }
});

let collapsed = false;
let lastScrollY = window.scrollY;
let programmaticScrollUntil = 0;

const stickyTop = () => topbar.offsetHeight - (collapsed ? collapseDistance() : 0);
const sectionHeadHeight = () => root.querySelector('.sec__head')?.offsetHeight || 0;

function collapseDistance() {
  return appbar.offsetHeight + (isDesktop() ? toolbar.offsetHeight : 0);
}

function updateStickyTop() {
  const shift = collapsed ? `${-collapseDistance()}px` : '0px';
  const top = `${stickyTop()}px`;
  topbar.style.setProperty('--topbar-shift', shift);
  for (const el of [refreshChip, ...root.querySelectorAll('.sec__head')]) el.style.setProperty('--sticky-top', top);
}

function setCollapsed(value) {
  if (value && !isDesktop() && !mobileSearch.hidden) value = false;
  if (value === collapsed) return;
  collapsed = value;
  updateStickyTop();
}

function onScroll() {
  const y = window.scrollY;
  const dy = y - lastScrollY;
  if (y < 80) setCollapsed(false);
  else if (performance.now() > programmaticScrollUntil && !gestures.isPainting()) {
    if (dy > 10) setCollapsed(true);
    else if (dy < -10) setCollapsed(false);
  }
  if (Math.abs(dy) > 10 || y < 80) lastScrollY = y;
  updateScrollSpy();
}

function buildTierPicker() {
  document.querySelector('.tier-bar').hidden = COLLECTION.single;
  tierPicker.innerHTML = COLLECTION.visibleTiers.map((t) => `<button type="button" class="seg__btn" data-pref="tier" data-value="${t.id}">`
    + `<b>${t.label}</b><small>${t.cards.length} cards</small></button>`).join('');
}

function updateTierChrome() {
  const tier = COLLECTION.getTier(store.getPrefs().tier);
  const rarities = new Set(tier.cards.map((c) => c.rarity));
  const ctypes = new Set(tier.cards.map((c) => c.ctype).filter(Boolean));
  for (const id of filters.sections) if (!tier.sectionIds.has(id)) filters.sections.delete(id);
  for (const id of filters.rarities) if (!rarities.has(id)) filters.rarities.delete(id);
  for (const id of filters.ctypes) if (!ctypes.has(id)) filters.ctypes.delete(id);
  for (const j of COLLECTION.jumps) jumpbar.querySelector(`[data-jump="${j.id}"]`).hidden = !tier.sectionIds.has(j.section || j.id);
  for (const el of document.querySelectorAll('[data-needs-sections]')) el.hidden = tier.sections.length < 2;
  const present = { rarity: rarities, section: tier.sectionIds, ctype: ctypes };
  for (const chip of document.querySelectorAll('[data-filter-toggle]')) {
    chip.hidden = !present[chip.dataset.filterToggle].has(chip.dataset.value);
  }
}

function changeTier() {
  const tier = COLLECTION.getTier(store.getPrefs().tier);
  completedGroups = null;
  updateTierChrome();
  syncControls();
  remount(true);
  refreshStats();
  announce(`${tier.name}: ${tier.cards.length} cards`);
}

function buildJumpbar() {
  jumpbar.innerHTML = COLLECTION.jumps.map((j) => `<button type="button" class="jump" data-jump="${j.id}" aria-current="false">`
    + `${j.icon ? `<svg class="rar" aria-hidden="true"><use href="#${j.icon}"/></svg>` : ''}`
    + `<span>${j.label}</span><span class="jump__count" data-jump-count="${j.id}"></span></button>`).join('');
  arrangeJumpbar();
}

function arrangeJumpbar() {
  const jumps = COLLECTION.arrangeSections(COLLECTION.jumps, store.getSectionOrder(), (j) => j.section || j.id);
  jumpbar.append(...jumps.map((j) => jumpbar.querySelector(`[data-jump="${j.id}"]`)));
}

function updateJumpbarVisibility() {
  const p = store.getPrefs();
  jumpbar.closest('.jumpbar').hidden = (p.view !== 'binder' && p.sort !== 'set') || COLLECTION.jumps.length < 2;
}

let spyQueued = false;
function updateScrollSpy() {
  if (spyQueued) return;
  spyQueued = true;
  requestAnimationFrame(() => {
    spyQueued = false;
    if (jumpbar.closest('.jumpbar').hidden) return;
    const line = stickyTop() + 72;
    let active = null;
    const starts = root.querySelectorAll('.card[data-starts]');
    const marks = starts.length ? starts : root.querySelectorAll('.sec:not([hidden])');
    const markLine = starts.length ? line + sectionHeadHeight() : line;
    const sectionOf = (el) => el.dataset.starts || el.dataset.section;
    for (const el of marks) {
      if (el.getBoundingClientRect().top <= markLine) active = sectionOf(el);
    }
    active ||= marks[0] && sectionOf(marks[0]);
    for (const j of RANGE_JUMPS) {
      if (j.section !== active) continue;
      const first = refs.get(j.from).li;
      const last = refs.get(j.to).li;
      if (!first.hidden && first.getBoundingClientRect().top <= line && last.getBoundingClientRect().bottom >= line) active = j.id;
    }
    for (const btn of jumpbar.children) {
      const on = btn.dataset.jump === active;
      if ((btn.getAttribute('aria-current') === 'true') === on) continue;
      btn.setAttribute('aria-current', String(on));
      if (on) {
        const left = btn.offsetLeft - 16;
        if (left < jumpbar.scrollLeft || btn.offsetLeft + btn.offsetWidth > jumpbar.scrollLeft + jumpbar.clientWidth) {
          jumpbar.scrollTo({ left, behavior: reducedMotion() ? 'auto' : 'smooth' });
        }
      }
    }
  });
}

function scrollToElement(el, { smooth = true } = {}) {
  const docTop = el.getBoundingClientRect().top + window.scrollY;
  const goingDown = docTop > window.scrollY + 10;
  const headerSpace = topbar.offsetHeight - (goingDown ? collapseDistance() : 0);
  const extra = el.classList.contains('card') ? sectionHeadHeight() + 8 : 0;
  const y = Math.max(0, docTop - headerSpace - extra);
  setCollapsed(goingDown && y > 80);
  programmaticScrollUntil = performance.now() + 900;
  window.scrollTo({ top: y, behavior: smooth && !reducedMotion() ? 'smooth' : 'auto' });
}

function jumpTo(id) {
  const jump = COLLECTION.jumps.find((j) => j.id === id);
  const target = jump?.from
    ? refs.get(jump.from).li
    : document.getElementById(`sec-${id}`) || root.querySelector(`.card[data-starts="${id}"]`);
  if (!target || target.hidden || target.closest('[hidden]')) {
    toast('That part of the set is hidden by your filters.', {
      action: { label: 'Clear filters', onClick: () => { clearFilters(); jumpTo(id); } },
    });
    return;
  }
  scrollToElement(target);
}

function firstCardInView() {
  if (window.scrollY < 120) return null;
  const line = stickyTop() + sectionHeadHeight();
  for (const li of root.querySelectorAll('.card:not([hidden])')) {
    if (li.getBoundingClientRect().bottom > line) return li;
  }
  return null;
}

function mountCollection() {
  const p = store.getPrefs();
  mount(root, { view: p.view, sort: p.sort, pockets: p.pockets, fillGaps: p.fillGaps, tier: p.tier, order: store.getSectionOrder() });
}

function remount(keepPosition = false) {
  const anchor = keepPosition ? firstCardInView() : null;
  mountCollection();
  updateJumpbarVisibility();
  applyFilters();
  updateSectionCounts(root);
  requestAnimationFrame(() => {
    updateStickyTop();
    updateImageSources(root);
    if (anchor?.isConnected && !anchor.hidden) scrollToElement(anchor, { smooth: false });
    updateScrollSpy();
  });
}

let statsQueued = false;
function queueStats() {
  if (statsQueued) return;
  statsQueued = true;
  requestAnimationFrame(() => {
    statsQueued = false;
    refreshStats();
  });
}

function refreshStats() {
  const s = compute();
  const set = s.byGroup.set;
  html.toggleAttribute('data-has-owned', set.owned > 0);
  document.querySelector('[data-stat="owned"]').textContent = set.owned;
  document.querySelector('[data-stat="total"]').textContent = set.total;
  document.querySelector('[data-stat="pct"]').textContent = `${percent(set.owned, set.total)}%`;
  document.querySelector('[data-stat="bar"]').style.setProperty('--p', set.owned / set.total);
  document.querySelector('.set-progress').setAttribute('aria-label', `${COLLECTION.single ? COLLECTION.name : s.tier.name}: ${set.owned} of ${set.total} cards. Open statistics`);
  const value = document.querySelector('[data-stat="value"]');
  value.hidden = !hasPrices() || !(s.value > 0);
  value.textContent = value.hidden ? '' : formatPrice(s.value, { short: true, approx: true });
  for (const el of jumpbar.querySelectorAll('[data-jump-count]')) {
    const g = s.byGroup[el.dataset.jumpCount];
    el.textContent = `${g.owned}/${g.total}`;
    el.parentElement.classList.toggle('is-complete', g.owned === g.total);
  }
  for (const el of document.querySelectorAll('[data-rarity-count]')) {
    const g = s.byRarity[el.dataset.rarityCount];
    el.textContent = `${g.owned}/${g.total}`;
  }
  for (const el of document.querySelectorAll('[data-section-count]')) {
    const g = s.bySection[el.dataset.sectionCount];
    el.textContent = `${g.owned}/${g.total}`;
  }
  for (const el of document.querySelectorAll('[data-ctype-count]')) {
    const cards = s.tier.cards.filter((c) => c.ctype === el.dataset.ctypeCount);
    el.textContent = `${cards.filter((c) => store.getQty(c.id) > 0).length}/${cards.length}`;
  }
  updateSectionCounts(root);
  if (document.getElementById('dlg-stats').open) document.getElementById('stats-body').innerHTML = renderStats(s);
  checkMilestones(s);
}

function checkMilestones(s) {
  const complete = ({ owned, total }) => total > 0 && owned === total;
  const done = new Set(COLLECTION.groups.filter((g) => complete(s.byGroup[g.id])).map((g) => g.id));
  if (completedGroups && celebrateNext) {
    const fresh = COLLECTION.groups.filter((g) => done.has(g.id) && !completedGroups.has(g.id));
    if (fresh.length) {
      const best = fresh[fresh.length - 1];
      const name = best.id === 'set' ? s.tier.name : best.name;
      toast(`${name} complete! Congratulations!`, { icon: 'i-sparkle', timeout: 8000, action: { label: 'Show it off', onClick: () => openNamed('stats') } });
      announce(`${name} complete`);
      if (!reducedMotion()) celebrate();
    }
  }
  completedGroups = done;
  celebrateNext = false;
}

const undoAction = () => ({ label: 'Undo', onClick: doUndo });

function doUndo() {
  const entry = store.undo();
  if (!entry) {
    toast('Nothing to undo');
    return;
  }
  toast(`Undone: ${store.describe(entry).toLowerCase()}`, { icon: 'i-undo', action: { label: 'Redo', onClick: doRedo } });
}

function doRedo() {
  const entry = store.redo();
  toast(entry ? `Redone: ${store.describe(entry).toLowerCase()}` : 'Nothing to redo', entry ? { action: undoAction() } : {});
}

function onCommit(entry, info) {
  if (!entry) return;
  storage.requestPersistence();
  const summary = store.describe(entry);
  announce(summary);
  if (entry.diffs.size === 1 && info.kind !== 'quickadd') {
    const [[id, d]] = entry.diffs;
    if (d.from > 1 && d.to === 0) {
      toast(`Unmarked ${COLLECTION.cardById.get(id).name} (had ${d.from} copies)`, { action: undoAction() });
    }
  } else {
    toast(summary, { icon: 'i-check', action: undoAction() });
  }
  queueStaleCheck();
}

let worthTimer = 0;

store.subscribe((ids, meta) => {
  clearTimeout(worthTimer);
  worthTimer = setTimeout(refreshWorth, 1200);
  if (ids) for (const id of ids) updateCard(id);
  else for (const id of refs.keys()) updateCard(id);
  if (meta.source !== 'external') celebrateNext = true;
  queueStats();
  if (!ids) applyFilters();
  else if (!gestures.isPainting()) queueStaleCheck();
});

const importHooks = {
  current: {
    currentId: COLLECTION.id,
    applyCurrent: (counts, how) => (how === 'merge' ? store.mergeAll(counts) : store.replaceAll(counts)),
  },
  undoCurrent(result) {
    if (result.currentEntry && store.lastEntry() === result.currentEntry) store.undo();
  },
  refresh: COLLECTION.isView ? store.reloadFromStorage : undefined,
};

const imageUrls = () => [...new Set(COLLECTION.cards.filter((c) => COLLECTION.hasImage(c)).map((c) => COLLECTION.imageUrl(c, 'sm')))];

const setText = (selector, text) => {
  for (const el of document.querySelectorAll(selector)) el.textContent = text;
};

async function prepareMenu() {
  const last = store.getPrefs().lastBackup;
  setText('[data-last-backup]', last ? `Last backup ${formatAgo(last)}` : 'A set or your whole collection, as a link, code, QR code or file');
  const supported = offlineSupported() && COLLECTION.game.OFFLINE_IMAGES !== false;
  for (const item of document.querySelectorAll('[data-offline-item]')) item.hidden = !supported;
  if (supported) {
    const urls = imageUrls();
    const saved = await countSavedImages(urls);
    const mb = Math.max(1, Math.round((urls.length * 21) / 1024));
    setText('[data-offline-status]', saved >= urls.length
      ? 'All card images saved ✓'
      : saved ? `${saved} of ${urls.length} saved. Tap to save the rest` : `Use the checklist with no signal (about ${mb} MB)`);
  }
}

async function saveOffline() {
  closeDialog(document.getElementById('dlg-menu'));
  const t = toast('Saving card images…', { icon: 'i-offline', timeout: 120000 });
  const msg = t.querySelector('.toast__msg');
  const { failed } = await saveImagesOffline(imageUrls(), (done, total) => {
    msg.textContent = `Saving card images… ${done}/${total}`;
  });
  toast(failed ? `Saved, but ${failed} images failed. Try again on a better connection.` : 'All card images are saved for offline use.', { icon: 'i-check' });
}

async function doReset() {
  const owned = store.ownedOwnCount();
  if (!owned) {
    toast(store.ownedCount() ? 'Only cards from other lists are marked here, so there’s nothing to reset.' : 'Your collection is already empty.');
    return;
  }
  const linkedNote = COLLECTION.linkedSets
    ? ` Cards that belong to ${COLLECTION.linkedSets.map((id) => COLLECTION.linkHomes.get(id).name).join(' and ')} stay marked.`
    : '';
  const ok = await confirmAction({
    title: `Reset ${COLLECTION.name}?`,
    text: `This unmarks all ${owned} cards in this set on this device.${linkedNote} Your other sets aren’t affected, and you can undo it straight away.`,
    confirmLabel: 'Reset',
  });
  if (!ok) return;
  store.replaceAll({});
  toast('Collection reset', { action: undoAction() });
}

const actions = {
  'open-search'() {
    mobileSearch.hidden = false;
    setCollapsed(false);
    updateStickyTop();
    mobileSearch.querySelector('input').focus();
  },
  'close-search'() {
    const input = mobileSearch.querySelector('input');
    input.blur();
    if (!input.value) {
      mobileSearch.hidden = true;
      updateStickyTop();
    }
  },
  'toggle-mode'() {
    store.setPref('mode', store.getPrefs().mode === 'check' ? 'count' : 'check');
  },
  'clear-filters': clearFilters,
  'refresh-filter': applyFilters,
  'save-offline': saveOffline,
  reset: doReset,
  async 'copy-missing'() {
    toast((await copyText(missingText())) ? 'Missing list copied.' : 'Couldn’t copy to the clipboard.', { icon: 'i-copy' });
  },
  async 'copy-dupes'() {
    const text = duplicatesText();
    if (!text) {
      toast('No duplicates yet. Switch to Count mode to track extra copies.');
      return;
    }
    toast((await copyText(text)) ? 'Duplicates list copied.' : 'Couldn’t copy to the clipboard.', { icon: 'i-copy' });
  },
};

function openPlaceholderSheet() {
  const p = store.getPrefs();
  import('../shared/placeholders.js').then((m) => m.openPlaceholders({
    collection: COLLECTION,
    tier: p.tier,
    pockets: p.pockets,
    fillGaps: p.fillGaps,
    order: store.getSectionOrder(),
    owned: (card) => store.getQty(card.id) > 0,
  }));
}

function openScanner() {
  const inView = COLLECTION.isView
    ? { game: html.dataset.game, route: (set, cardId) => COLLECTION.cards.find((c) => COLLECTION.viewSets[c.s].id === set && c.c === cardId)?.id || null }
    : { prefer: COLLECTION.id, route: COLLECTION.linkedId };
  import('../scan/scan.js').then((m) => m.openScanner({
    ...inView,
    current(id, delta) {
      const from = store.getQty(id);
      store.set(id, from + delta);
      storage.requestPersistence();
      return { from, to: store.getQty(id) };
    },
  }), () => toast('Couldn’t load the scanner. Check your connection and try again.'));
}

function selectSheetTab(name, { focus = false } = {}) {
  const dlg = document.getElementById('dlg-filters');
  for (const tab of dlg.querySelectorAll('[data-sheet-tab]')) {
    const on = tab.dataset.sheetTab === name;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    if (on && focus) tab.focus();
  }
  for (const el of dlg.querySelectorAll('[data-tab-panel]')) {
    const off = el.dataset.tabPanel !== name;
    if (el.classList.contains('sheet__body')) el.toggleAttribute('data-inactive', off);
    else el.hidden = off;
  }
  dlg.querySelector('.sheet__panes').scrollTop = 0;
}

function openNamed(requested) {
  let name = requested;
  if (name === 'scan') return openScanner();
  if (name === 'export') return openExport();
  if (name === 'wants') return openWants();
  if (name === 'placeholders') return openPlaceholderSheet();
  if (name === 'list' && viewChrome) {
    viewChrome.prepareViewShare();
    name = 'view-share';
  }
  const dlg = document.getElementById(DIALOGS[name]);
  if (!dlg) return;
  if (name === 'filters') selectSheetTab('filter');
  if (name === 'stats') document.getElementById('stats-body').innerHTML = renderStats(compute());
  if (name === 'list') prepareListShare();
  if (name === 'menu') prepareMenu();
  if (name === 'order') order.prepare();
  openDialog(dlg);
}

function wireControls() {
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-pref][data-value], [data-pref-toggle], [data-filter], [data-filter-toggle], [data-open], [data-action], [data-jump], [data-sheet-tab]');
    if (!t) return;
    if (t.matches('[data-pref][data-value]')) {
      const key = t.dataset.pref;
      store.setPref(key, key === 'pockets' ? Number(t.dataset.value) : t.dataset.value);
      if (t.dataset.setView) store.setPref('view', t.dataset.setView);
    } else if (t.matches('[data-pref-toggle]')) {
      const key = t.dataset.prefToggle;
      store.setPref(key, !store.getPrefs()[key]);
      if (t.dataset.setView) store.setPref('view', t.dataset.setView);
    } else if (t.matches('[data-filter]')) {
      filters.status = t.dataset.value;
      filtersChanged();
    } else if (t.matches('[data-filter-toggle]')) {
      const set = toggleSet(t.dataset.filterToggle);
      if (set.has(t.dataset.value)) set.delete(t.dataset.value);
      else set.add(t.dataset.value);
      filtersChanged();
    } else if (t.matches('[data-open]')) {
      openNamed(t.dataset.open);
    } else if (t.matches('[data-action]')) {
      actions[t.dataset.action]?.();
    } else if (t.matches('[data-jump]')) {
      jumpTo(t.dataset.jump);
    } else if (t.matches('[data-sheet-tab]')) {
      selectSheetTab(t.dataset.sheetTab);
    }
  });

  document.querySelector('.sheet-tabs').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    selectSheetTab(e.target.dataset.sheetTab === 'filter' ? 'view' : 'filter', { focus: true });
  });
  desktopQuery.addEventListener('change', () => selectSheetTab('filter'));

  for (const select of document.querySelectorAll('[data-pref-select]')) {
    select.addEventListener('change', () => store.setPref(select.dataset.prefSelect, select.value));
  }

  let searchTimer = 0;
  for (const input of document.querySelectorAll('[data-search]')) {
    input.addEventListener('input', () => {
      for (const other of document.querySelectorAll('[data-search]')) if (other !== input) other.value = input.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => setQuery(input.value), 120);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        input.value = '';
        setQuery('');
        input.blur();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (isDesktop()) root.querySelector('.card:not([hidden]) .card__hit')?.focus();
        else input.blur();
      }
    });
  }

  document.addEventListener('keydown', (e) => {
    const typing = e.target.closest('input, textarea, select, [contenteditable]');
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey && !typing && !openDialogs().length) {
      const key = e.key.toLowerCase();
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
      } else if (key === 'y') {
        e.preventDefault();
        doRedo();
      }
      return;
    }
    if (typing || mod || e.altKey || openDialogs().length) return;
    if (e.key === '/') {
      e.preventDefault();
      if (isDesktop()) document.querySelector('.search--desktop input').focus();
      else actions['open-search']();
    } else if ((e.key === 'q' || e.key === 'Q') && !COLLECTION.isView) {
      e.preventDefault();
      openNamed('quickadd');
    } else if (e.key === 'm' || e.key === 'M') {
      actions['toggle-mode']();
    } else if (e.key === '?') {
      openNamed('help');
    }
  });

  window.addEventListener('scroll', onScroll, { passive: true });
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      updateStickyTop();
      updateImageSources(root);
    }, 150);
  });
  new ResizeObserver(updateStickyTop).observe(topbar);
  window.addEventListener('hashchange', checkIncomingLink);

  root.addEventListener('load', (e) => {
    if (e.target.tagName === 'IMG') e.target.parentElement.classList.add('is-loaded');
  }, true);
  root.addEventListener('error', (e) => {
    const img = e.target;
    if (img.tagName !== 'IMG' || !img.getAttribute('src')) return;
    if (img.src.includes('/lg/')) img.src = img.src.replace('/lg/', '/sm/');
    else img.closest('.card')?.classList.add('no-img');
  }, true);
}

function buildFilterChips() {
  document.getElementById('rarity-chips').innerHTML = COLLECTION.rarities.filter((r) => r.filter !== false)
    .map((r) => `<button type="button" class="chip" data-filter-toggle="rarity" data-value="${r.id}">${rarityIconById(r.id)}`
      + `<span>${r.name}</span><span class="chip__count" data-rarity-count="${r.id}"></span></button>`)
    .join('');
  document.getElementById('section-chips').innerHTML = COLLECTION.sections
    .map((s) => `<button type="button" class="chip" data-filter-toggle="section" data-value="${s.id}">`
      + `<span>${s.name}</span><span class="chip__count" data-section-count="${s.id}"></span></button>`)
    .join('');
  document.getElementById('rarity-field').hidden = !document.getElementById('rarity-chips').children.length;
  document.getElementById('section-field').hidden = COLLECTION.sections.length < 2;
  const types = COLLECTION.game.CARD_TYPES || {};
  const present = new Set(COLLECTION.cards.map((c) => c.ctype).filter(Boolean));
  const ctypeChips = Object.entries(types).filter(([id]) => present.has(id));
  document.getElementById('ctype-chips').innerHTML = ctypeChips
    .map(([id, t]) => `<button type="button" class="chip" data-filter-toggle="ctype" data-value="${id}"><span>${t.name}</span><span class="chip__count" data-ctype-count="${id}"></span></button>`)
    .join('');
  document.getElementById('ctype-field').hidden = ctypeChips.length < 2;
  document.querySelector('#ctype-field .field__label').textContent = COLLECTION.game.CARD_TYPE_LABEL || 'Card type';
}

function fillHelp() {
  const tiers = COLLECTION.visibleTiers;
  const tierHelp = document.querySelector('[data-help="tiers"]');
  if (COLLECTION.single) tierHelp.remove();
  else if (COLLECTION.help?.tiers) tierHelp.innerHTML = COLLECTION.help.tiers;
  else {
    const labels = tiers.map((t) => t.label);
    tierHelp.innerHTML = `<b>${labels.slice(0, -1).join(', ')} or ${labels[labels.length - 1]}:</b> pick what you’re collecting above the cards. `
      + `${tiers.map((t) => `${t.label} is ${t.cards.length} cards`).join(', ')}. Cards you’ve marked are kept when you switch.`;
  }
  const example = COLLECTION.quickAdd.example;
  const qaHelp = document.querySelector('[data-help="quickadd"]');
  if (example) qaHelp.innerHTML = `<b>Quick add</b> takes card numbers such as <code>${example}</code>.`;
}

let linkedCardNotice = false;

function showLinkedCard() {
  const m = /^#card-(.+)$/.exec(location.hash);
  if (!m) return;
  const r = refs.get(decodeURIComponent(m[1]));
  if (!r) return;
  if (!r.li.isConnected) {
    linkedCardNotice = true;
    toast('That card isn’t in the tier you’re collecting here. Switch tier to see it.');
    return;
  }
  requestAnimationFrame(() => {
    scrollToElement(r.li, { smooth: false });
    r.li.classList.add('is-flash');
    r.li.addEventListener('animationend', () => r.li.classList.remove('is-flash'), { once: true });
  });
}

function init() {
  initDialogs();
  initHeader();
  setCurrency(store.getPrefs().currency);
  buildCards();
  buildTierPicker();
  buildFilterChips();
  buildJumpbar();
  fillHelp();
  updateTierChrome();
  applyPrefs();

  info = initInfo();
  order = initOrder();
  gestures = initGestures(root, {
    getMode: () => store.getPrefs().mode,
    getInsets: () => ({
      top: stickyTop() + sectionHeadHeight(),
      bottom: isDesktop() ? 0 : bottombar.offsetHeight,
    }),
    onCommit,
    onOpen: (id) => viewer.open(id),
    onInfo: (id) => info.open(id),
  });
  viewer = initViewer({
    getOrder: () => shownIds(),
    onCommit,
  });
  if (!COLLECTION.isView) initQuickAdd({
    onApply(action, counts) {
      const entry = store.update([...counts].map(([id, n]) => {
        const q = store.getQty(id);
        return [id, action === 'add' ? q + n : action === 'owned' ? Math.max(q, 1) : 0];
      }));
      closeDialog(document.getElementById('dlg-quickadd'));
      if (entry) onCommit(entry, { kind: 'quickadd' });
      else toast('No changes. Those cards were already marked that way.');
      return true;
    },
  });
  if (!COLLECTION.isView) initListShare();
  initExport(COLLECTION.isView ? {} : { currentId: COLLECTION.id });
  initWants(COLLECTION.isView
    ? {
      page: {
        model: COLLECTION,
        counts: () => Object.fromEntries(COLLECTION.cards.map((c) => [c.id, store.getQty(c.id)]).filter(([, n]) => n > 0)),
        tier: () => COLLECTION.getTier(store.getPrefs().tier),
      },
    }
    : { currentId: COLLECTION.id });
  initImport(importHooks);

  viewChrome?.initViewChrome();

  const p = store.getPrefs();
  mountCollection();
  updateJumpbarVisibility();
  applyFilters();
  refreshStats();
  wireControls();
  updateStickyTop();
  requestAnimationFrame(() => {
    updateStickyTop();
    updateImageSources(root);
    updateScrollSpy();
  });
  setTimeout(refreshWorth, 1500);

  if (!store.isStorageOk()) document.getElementById('storage-banner').hidden = false;
  initInstallBanner();
  checkIncomingLink();
  initPWA();
  showLinkedCard();

  if (!p.tipSeen) {
    setTimeout(() => {
      if (openDialogs().length || linkedCardNotice) return;
      toast(isTouch
        ? 'Tip: tap a card to mark it. Press and hold, then drag, to mark lots at once.'
        : 'Tip: click a card to mark it. Click and drag, or Shift-click, to mark lots at once.', {
        icon: 'i-sparkle',
        timeout: 9000,
        action: { label: 'Got it', onClick() {} },
      });
      store.setPref('tipSeen', true);
    }, 1000);
  }
}

init();
