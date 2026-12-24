import { placeholderCards, placeholderFileName, placeholderPdf, sheetCount } from '../core/placeholders.js';
import * as storage from '../core/storage.js';
import { openDialog, toast, announce } from './ui.js';
import { plural } from './format.js';

const MAX_WIDTH = 480;
const WORKERS = 6;
const LARGE = 500;
const KB_PER_PICTURE = 60;
const FADE = 0.45;

let dlg = null;
let ctx = null;
let state = null;
let run = null;
let ready = null;

const part = (name) => dlg.querySelector(`[data-ph="${name}"]`);
const canPicture = () => ctx.collection.game.OFFLINE_IMAGES !== false;

function placed(which = state.which) {
  const { collection, pockets, fillGaps, order, owned } = ctx;
  return placeholderCards(collection, { tier: state.tier, which, pockets, fillGaps, order, owned });
}

function forget() {
  if (ready) URL.revokeObjectURL(ready.url);
  ready = null;
}

function press(selector, value, key) {
  for (const button of dlg.querySelectorAll(selector)) button.setAttribute('aria-pressed', String(button.dataset[key] === value));
}

function paint() {
  const { collection } = ctx;
  const every = placed('every').length;
  const missing = placed('missing').length;
  part('every-count').textContent = plural(every, 'card', 'cards');
  part('missing-count').textContent = plural(missing, 'card', 'cards');
  press('[data-ph-tier]', state.tier, 'phTier');
  press('[data-ph-which]', state.which, 'phWhich');
  press('[data-ph-style]', state.style, 'phStyle');
  part('tier-field').hidden = collection.single;
  part('style-field').hidden = !canPicture();
  part('style-note').hidden = canPicture();
  const n = state.which === 'every' ? every : missing;
  const sheets = sheetCount(n);
  let summary = n ? `${plural(n, 'card', 'cards')} on ${plural(sheets, 'A4 sheet', 'A4 sheets')}.` : 'You have every card in this tier, so there’s nothing to print. Choose Every card to print them all.';
  if (n > LARGE && state.style === 'picture') {
    const mb = Math.max(1, Math.round((n * KB_PER_PICTURE) / 1024));
    summary += ` That’s a lot of pictures, so it could take a few minutes and make a file of about ${mb} MB. Outline only is much quicker.`;
  }
  if (ready) summary = 'PDF saved. Print it at 100% so the cards come out the right size.';
  part('summary').textContent = summary;
  const download = part('download');
  download.disabled = !n || Boolean(run);
  download.lastChild.textContent = ready ? 'Download again' : 'Download PDF';
  part('close').textContent = ready && !run ? 'Done' : 'Cancel';
  for (const button of dlg.querySelectorAll('[data-ph-tier], [data-ph-which], [data-ph-style]')) button.disabled = Boolean(run);
}

function paintTiers() {
  part('tiers').innerHTML = ctx.collection.visibleTiers.map((t) => `<button type="button" class="seg__btn" data-ph-tier="${t.id}">`
    + `<b>${t.label}</b><small>${plural(t.cards.length, 'card', 'cards')}</small></button>`).join('');
}

function progress(text, done = 0, total = 0) {
  const box = part('progress');
  box.hidden = !text;
  part('progress-text').textContent = text || '';
  box.querySelector('.bar').style.setProperty('--p', total ? done / total : 0);
}

async function jpegOf(url, signal) {
  const res = await fetch(url, { signal, credentials: 'omit' });
  if (!res.ok) throw new Error(`${res.status}`);
  const bitmap = await createImageBitmap(await res.blob());
  const scale = Math.min(1, MAX_WIDTH / bitmap.width);
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const c2d = canvas.getContext('2d');
  c2d.fillStyle = '#fff';
  c2d.fillRect(0, 0, width, height);
  c2d.drawImage(bitmap, 0, 0, width, height);
  c2d.fillStyle = `rgba(255, 255, 255, ${FADE})`;
  c2d.fillRect(0, 0, width, height);
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  if (!blob) throw new Error('jpeg');
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
}

async function loadPictures(cards, signal) {
  const { collection } = ctx;
  const byUrl = new Map();
  for (const { card } of cards) {
    if (!collection.hasImage(card)) continue;
    const url = collection.imageUrl(card, 'lg');
    if (!byUrl.has(url)) byUrl.set(url, { ids: [], small: collection.imageUrl(card, 'sm') });
    byUrl.get(url).ids.push(card.id);
  }
  const images = new Map();
  const queue = [...byUrl.keys()];
  const total = queue.length;
  let done = 0;
  progress(`Adding pictures: 0 of ${total}`, 0, total);
  async function worker() {
    for (let url = queue.shift(); url && !signal.aborted; url = queue.shift()) {
      try {
        const { ids, small } = byUrl.get(url);
        const picture = await jpegOf(url, signal).catch((err) => {
          if (signal.aborted) throw err;
          return jpegOf(small, signal);
        });
        const image = { key: url, ...picture };
        for (const id of ids) images.set(id, image);
      } catch {
        if (signal.aborted) return;
      }
      done++;
      progress(`Adding pictures: ${done} of ${total}`, done, total);
    }
  }
  await Promise.all(Array.from({ length: WORKERS }, worker));
  return images;
}

function click() {
  const a = document.createElement('a');
  a.href = ready.url;
  a.download = ready.name;
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
}

function save(blob, name) {
  forget();
  ready = { url: URL.createObjectURL(blob), name };
  click();
}

async function build() {
  if (ready) {
    click();
    return;
  }
  const controller = new AbortController();
  run = controller;
  const { signal } = controller;
  paint();
  const { collection } = ctx;
  const cards = placed();
  const tier = collection.getTier(state.tier);
  const tierName = collection.single ? '' : tier.name;
  try {
    const images = state.style === 'picture' ? await loadPictures(cards, signal) : new Map();
    if (signal.aborted) return;
    progress('Making the PDF…', 1, 1);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const heading = [collection.name, tierName, state.which === 'every' ? 'Every card' : 'Missing cards'].filter(Boolean).join(' · ');
    const { parts, sheets, pictures } = placeholderPdf({
      game: collection.game, cards, style: state.style, images,
      title: `${collection.name} binder placeholders`, heading, setNames: Boolean(collection.isView),
    });
    if (signal.aborted) return;
    const name = placeholderFileName(collection.name, tierName, state.which);
    save(new Blob(parts, { type: 'application/pdf' }), name);
    const outlines = state.style === 'picture' ? cards.length - pictures : 0;
    announce(`Saved ${name}, ${plural(sheets, 'sheet', 'sheets')}.`);
    if (outlines) toast(`${plural(outlines, 'card is', 'cards are')} printed as ${outlines === 1 ? 'an outline, as its picture' : 'outlines, as their pictures'} couldn’t be loaded.`, { icon: 'i-info', timeout: 8000 });
  } catch (err) {
    if (!signal.aborted) toast('Couldn’t make the PDF. Try again, or choose Outline only.', { icon: 'i-info' });
    console.error(err);
  } finally {
    if (run === controller) run = null;
    progress('');
    paint();
  }
}

function init() {
  dlg = document.getElementById('dlg-placeholders');
  dlg.addEventListener('click', (e) => {
    const t = e.target.closest('[data-ph-tier], [data-ph-which], [data-ph-style], [data-ph="download"]');
    if (!t || t.disabled) return;
    if (t.dataset.ph === 'download') {
      build();
      return;
    }
    if (t.dataset.phTier) state.tier = t.dataset.phTier;
    if (t.dataset.phWhich) state.which = t.dataset.phWhich;
    if (t.dataset.phStyle) {
      state.style = t.dataset.phStyle;
      storage.setPref('placeholderStyle', state.style);
    }
    forget();
    paint();
  });
  dlg.addEventListener('close', () => {
    run?.abort();
    run = null;
    progress('');
    forget();
  });
}

export function openPlaceholders(options) {
  if (!dlg) init();
  ctx = options;
  forget();
  state = {
    tier: options.tier,
    which: 'missing',
    style: canPicture() && storage.getPrefs().placeholderStyle !== 'outline' ? 'picture' : 'outline',
  };
  part('style-note').textContent = `${ctx.collection.game.shortName} card pictures can’t be added to a PDF, so these sheets show each card’s outline, number and name.`;
  paintTiers();
  paint();
  openDialog(dlg);
}
