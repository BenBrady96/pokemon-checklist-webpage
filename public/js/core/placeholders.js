import { A4_MM, MM, Pdf, measure, num, scissorsOps, textOps } from './pdf.js';

export const PER_SHEET = 9;
const COLS = 3;
const LEAD = 2;
const EXTEND = 2.5;
const SCISSORS = 10;
const SCISSORS_MM = (SCISSORS * 0.961) / MM;
const CUT_HINT = '✂ Cut along the dashed lines';
const SITE = 'bindertracker.co.uk';
const MARK = ['PLACEHOLDER', 'NOT A REAL CARD'];
const BAND_MM = 21;

const INK = '0.13 0.13 0.13';
const MUTED = '0.38 0.38 0.38';
const CUT = '0.3 0.3 0.3';
const FRAME = '0.78 0.78 0.78';
const paint = (colour) => `${colour} rg ${colour} RG `;

export const cardSize = (game) => game.CARD_MM || [63, 88];

export function placeholderCards(collection, { tier, which = 'missing', pockets = 9, fillGaps = false, order = null, owned = () => false }) {
  const { sections } = collection.getTier(tier);
  const placed = [];
  let page = 1;
  let i = 0;
  for (const section of collection.arrangeSections(sections, order)) {
    const cards = collection.cardsBySection.get(section.id) || [];
    if (!fillGaps) i = 0;
    for (const card of cards) {
      placed.push({ card, page: (fillGaps ? 1 : page) + Math.floor(i / pockets), pocket: (i % pockets) + 1 });
      i++;
    }
    if (!fillGaps) page += Math.ceil(cards.length / pockets);
  }
  return which === 'every' ? placed : placed.filter((p) => !owned(p.card));
}

export const sheetCount = (cards) => Math.ceil(cards / PER_SHEET);

const slug = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const placeholderFileName = (name, tierName, which) => `${[slug(name) || 'binder', slug(tierName), which === 'every' ? 'every-card' : 'missing', 'placeholders'].filter(Boolean).join('-')}.pdf`;

function wrap(text, size, bold, width) {
  if (text.includes(' - ') && measure(text, size, bold) > width) {
    const parts = text.split(' - ');
    return parts.flatMap((part, i) => wrapWords(i < parts.length - 1 ? `${part} -` : part, size, bold, width));
  }
  return wrapWords(text, size, bold, width);
}

function wrapWords(text, size, bold, width) {
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next, size, bold) <= width) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = word;
    while (measure(line, size, bold) > width && line.length > 1) {
      const chars = [...line];
      let cut = chars.length - 1;
      while (cut > 1 && measure(chars.slice(0, cut).join(''), size, bold) > width) cut--;
      lines.push(chars.slice(0, cut).join(''));
      line = chars.slice(cut).join('');
    }
  }
  if (line) lines.push(line);
  return lines;
}

export function fitText(text, { size, min, width, lines = 1, bold = false }) {
  for (let s = size; s >= min - 0.01; s -= 0.5) {
    const out = wrap(text, s, bold, width);
    if (out.length <= lines) return { lines: out, size: s };
  }
  const out = wrap(text, min, bold, width).slice(0, lines);
  let last = out[lines - 1] || '';
  while (last && measure(`${last}…`, min, bold) > width) last = [...last].slice(0, -1).join('').trimEnd();
  out[lines - 1] = `${last}…`;
  return { lines: out, size: min };
}

function sheetLayout(game) {
  const [cw, ch] = cardSize(game);
  const [pw, ph] = A4_MM;
  const spare = ph - ch * 3;
  return { cw, ch, pw, ph, left: (pw - cw * COLS) / 2, top: spare * 0.45 };
}

const rarityLine = (card) => [card.rarityName, card.variantText].filter(Boolean).join(' · ');

export function placeholderPdf({ game, cards, style = 'outline', images = new Map(), title, heading, setNames = false }) {
  const L = sheetLayout(game);
  const pdf = new Pdf({ title });
  const sheets = Math.max(1, sheetCount(cards.length));
  const x = (mm) => mm * MM;
  const y = (mmFromTop) => (L.ph - mmFromTop) * MM;
  let pictures = 0;

  const centred = (text, cx, top, size, bold = false) => textOps(text, x(cx) - (measure(text, size, bold) / 2), y(top), size, bold);

  function block(text, opts, cx, firstBaseline, lineGap) {
    const fit = fitText(text, opts);
    let ops = '';
    fit.lines.forEach((line, i) => {
      ops += centred(line, cx, firstBaseline + i * lineGap * (fit.size / opts.size), fit.size, opts.bold);
    });
    return ops;
  }

  function bandOps(card, left, top) {
    const cx = left + L.cw / 2;
    const bandTop = top + (L.ch - BAND_MM) / 2;
    const bandBottom = bandTop + BAND_MM;
    const edge = (at) => `${num(x(left))} ${num(y(at))} m ${num(x(left + L.cw))} ${num(y(at))} l S\n`;
    return `1 1 1 rg ${num(x(left))} ${num(y(bandBottom))} ${num(x(L.cw))} ${num(x(BAND_MM))} re f\n`
      + `${INK} RG 0.75 w ${edge(bandTop)}${edge(bandBottom)}`
      + `${paint(INK)}${centred(MARK[0], cx, bandTop + 7, 14, true)}${centred(MARK[1], cx, bandTop + 12.5, 11, true)}`
      + `${paint(MUTED)}${block(card.numberText, { size: 9, min: 6, width: x(L.cw - 6), lines: 1 }, cx, bandTop + 18, 3.5)}`;
  }

  function cellOps({ card, page, pocket }, left, top) {
    const image = style === 'picture' ? images.get(card.id) : null;
    if (image) {
      pictures++;
      const name = pdf.image(image.key, image);
      const picture = `q ${num(x(L.cw))} 0 0 ${num(x(L.ch))} ${num(x(left))} ${num(y(top + L.ch))} cm /${name} Do Q\n`;
      return { ops: picture + bandOps(card, left, top), image: name };
    }
    const cx = left + L.cw / 2;
    const where = `Page ${page} · Pocket ${pocket}`;
    const set = setNames && card.setName && !String(card.numberText).includes(card.setName) ? card.setName : '';
    const inset = 2.5;
    const r = x(2.5);
    const fx = x(left + inset);
    const fy = y(top + L.ch - inset);
    const fw = x(L.cw - inset * 2);
    const fh = x(L.ch - inset * 2);
    const k = r * 0.5523;
    let ops = `${FRAME} RG 0.5 w ${num(fx + r)} ${num(fy)} m ${num(fx + fw - r)} ${num(fy)} l `
      + `${num(fx + fw - r + k)} ${num(fy)} ${num(fx + fw)} ${num(fy + r - k)} ${num(fx + fw)} ${num(fy + r)} c `
      + `${num(fx + fw)} ${num(fy + fh - r)} l `
      + `${num(fx + fw)} ${num(fy + fh - r + k)} ${num(fx + fw - r + k)} ${num(fy + fh)} ${num(fx + fw - r)} ${num(fy + fh)} c `
      + `${num(fx + r)} ${num(fy + fh)} l `
      + `${num(fx + r - k)} ${num(fy + fh)} ${num(fx)} ${num(fy + fh - r + k)} ${num(fx)} ${num(fy + fh - r)} c `
      + `${num(fx)} ${num(fy + r)} l `
      + `${num(fx)} ${num(fy + r - k)} ${num(fx + r - k)} ${num(fy)} ${num(fx + r)} ${num(fy)} c h S\n`;
    const inner = L.cw - 10;
    ops += `${paint(INK)}${block(card.numberText, { size: 13, min: 8, width: x(inner), lines: 1, bold: true }, cx, top + 15, 5)}`;
    const fit = fitText(card.name, { size: 12, min: 8, width: x(inner), lines: 4, bold: true });
    const gap = 4.9 * (fit.size / 12);
    const nameTop = top + L.ch * 0.46 - ((fit.lines.length - 1) * gap) / 2;
    fit.lines.forEach((line, i) => {
      ops += centred(line, cx, nameTop + i * gap, fit.size, true);
    });
    let line = nameTop + (fit.lines.length - 1) * gap + 5.5;
    ops += `${paint(MUTED)}${block(rarityLine(card), { size: 8, min: 6, width: x(inner), lines: 2 }, cx, line, 3.3)}`;
    if (set) ops += block(set, { size: 7.5, min: 6, width: x(inner), lines: 2 }, cx, line + 4.2, 3);
    ops += centred(where, cx, top + L.ch - 6, 7);
    return { ops, image: null };
  }

  function gridOps(count) {
    const rows = Math.ceil(count / COLS);
    const cols = Math.min(count, COLS);
    const inCol = (c) => (c < 0 || c >= cols ? 0 : Math.floor(count / COLS) + (c < count % COLS ? 1 : 0));
    const inRow = (r) => (r < 0 || r >= rows ? 0 : Math.min(COLS, count - r * COLS));
    const seg = (x1, y1, x2, y2) => `${num(x(x1))} ${num(y(y1))} m ${num(x(x2))} ${num(y(y2))} l S\n`;
    const away = LEAD + 0.4 + SCISSORS_MM / 2;
    let lines = '';
    let marks = '';
    for (let c = 0; c <= cols; c++) {
      const vx = L.left + c * L.cw;
      const end = L.top + Math.max(inCol(c - 1), inCol(c)) * L.ch;
      lines += seg(vx, L.top - LEAD, vx, end + EXTEND);
      marks += scissorsOps(x(vx), y(L.top - away), SCISSORS, 90);
    }
    for (let r = 0; r <= rows; r++) {
      const hy = L.top + r * L.ch;
      const end = L.left + Math.max(inRow(r - 1), inRow(r)) * L.cw;
      lines += seg(L.left - LEAD, hy, end + EXTEND, hy);
      marks += scissorsOps(x(L.left - away), y(hy), SCISSORS, 180);
    }
    return `q ${CUT} RG 0.75 w [3 2] 0 d\n${lines}Q\n${paint(CUT)}${marks}`;
  }

  function headerOps(sheet) {
    const width = L.cw * COLS;
    const right = `${CUT_HINT} · Sheet ${sheet + 1} of ${sheets}`;
    const rightWidth = measure(right, 8) / MM;
    const fit = fitText(heading, { size: 8, min: 6, width: x(width - rightWidth - 6), lines: 1, bold: true });
    return `${paint(INK)}${textOps(fit.lines[0], x(L.left), y(6.5), fit.size, true)}`
      + `${paint(MUTED)}${textOps(right, x(L.left + width) - measure(right, 8), y(6.5), 8)}`;
  }

  function footerOps() {
    const width = L.cw * COLS;
    const base = L.ph - 12;
    const barY = num(y(base - 1));
    const x0 = num(x(L.left));
    const x1 = num(x(L.left + 50));
    let ops = `${INK} RG 0.8 w ${x0} ${barY} m ${x1} ${barY} l S `
      + `${x0} ${num(y(base - 1) - 2.4)} m ${x0} ${num(y(base - 1) + 2.4)} l S ${x1} ${num(y(base - 1) - 2.4)} m ${x1} ${num(y(base - 1) + 2.4)} l S\n`;
    ops += `${paint(INK)}${textOps('Print at 100% (Actual size). This bar should be 5 cm long.', x(L.left + 53), y(base), 6.5)}`;
    ops += textOps(SITE, x(L.left + width) - measure(SITE, 6.5, true), y(base), 6.5, true);
    if (game.disclaimer) {
      const fit = fitText(game.disclaimer, { size: 5, min: 4, width: x(width), lines: 2 });
      ops += `${paint(MUTED)}`;
      fit.lines.forEach((line, i) => {
        ops += textOps(line, x(L.left), y(L.ph - 8.6 + i * 2.1 * (fit.size / 5)), fit.size);
      });
    }
    return ops;
  }

  const footer = footerOps();
  for (let s = 0; s < sheets; s++) {
    const slots = cards.slice(s * PER_SHEET, (s + 1) * PER_SHEET);
    let ops = headerOps(s) + footer;
    const used = [];
    slots.forEach((slot, i) => {
      const cell = cellOps(slot, L.left + (i % COLS) * L.cw, L.top + Math.floor(i / COLS) * L.ch);
      ops += cell.ops;
      if (cell.image) used.push(cell.image);
    });
    if (slots.length) ops += gridOps(slots.length);
    pdf.page(ops, used);
  }
  return { parts: pdf.output(), sheets, pictures };
}
