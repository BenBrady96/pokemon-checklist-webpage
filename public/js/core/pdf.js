export const MM = 72 / 25.4;
export const A4_MM = [210, 297];

const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

const EXTRA_WIDTHS = {
  '‘': [222, 278], '’': [222, 278], '‚': [222, 278], '“': [333, 500], '”': [333, 500], '„': [333, 500],
  '–': [556, 556], '\u2014': [1000, 1000], '…': [1000, 1000], '•': [350, 350], '·': [278, 278], '×': [584, 584],
  '©': [737, 737], '®': [737, 737], '™': [1000, 1000], '°': [400, 400], 'ß': [611, 611], 'æ': [889, 889],
  'Æ': [1000, 1000], 'œ': [944, 944], 'Œ': [1000, 1000], 'ø': [611, 611], 'Ø': [778, 778], '¡': [333, 333],
  '¿': [611, 611], '½': [834, 834], '¼': [834, 834], '¾': [834, 834], '\u00a0': [278, 278], '‰': [1000, 1000],
  '‹': [333, 333], '›': [333, 333], '«': [556, 556], '»': [556, 556], '¶': [537, 556], '¦': [260, 280],
  '±': [584, 584], '÷': [584, 584], '¬': [584, 584], 'µ': [556, 611], 'ª': [370, 370], 'º': [365, 365],
  'ð': [556, 611], 'þ': [556, 611], 'Þ': [667, 667], 'Ð': [722, 722], '¹': [333, 333], '²': [333, 333], '³': [333, 333],
};

const WIN_HIGH = {
  '€': 128, '‚': 130, 'ƒ': 131, '„': 132, '…': 133, '†': 134, '‡': 135, 'ˆ': 136, '‰': 137, 'Š': 138, '‹': 139,
  'Œ': 140, 'Ž': 142, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '\u2014': 151, '˜': 152, '™': 153,
  'š': 154, '›': 155, 'œ': 156, 'ž': 158, 'Ÿ': 159,
};

const WIN = new Map();
for (let c = 32; c < 127; c++) WIN.set(String.fromCharCode(c), c);
for (let c = 160; c < 256; c++) WIN.set(String.fromCharCode(c), c);
for (const [ch, code] of Object.entries(WIN_HIGH)) WIN.set(ch, code);

const SYMBOL = new Map([['α', [97, 631]], ['β', [98, 549]], ['γ', [103, 411]], ['δ', [100, 494]], ['Ω', [87, 768]]]);
const DINGBATS = new Map([['✂', [34, 961]]]);
const SHAPES = new Map([['★', 'star'], ['☆', 'star-open'], ['◇', 'diamond'], ['♀', 'female'], ['♂', 'male']]);
const SHAPE_WIDTH = 800;

const CJK = /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/u;
const CJK_ALL = new RegExp(CJK.source, 'gu');

export function cleanText(text) {
  let s = String(text ?? '');
  if (CJK.test(s)) {
    s = s.replace(CJK_ALL, '').trim();
    s = /^\[(.+)\]$/.exec(s)?.[1] ?? s;
  }
  return s.replace(/\s+/g, ' ').trim();
}

const stripMarks = (ch) => ch.normalize('NFD').replace(/\p{M}/gu, '');

function charWidth(ch, bold) {
  const code = ch.charCodeAt(0);
  if (code >= 32 && code < 127) return (bold ? BOLD : REGULAR)[code - 32];
  if (EXTRA_WIDTHS[ch]) return EXTRA_WIDTHS[ch][bold ? 1 : 0];
  const base = stripMarks(ch);
  if (base && base !== ch && base.charCodeAt(0) < 127) return charWidth(base[0], bold);
  return 556;
}

function glyphs(ch) {
  if (WIN.has(ch)) return [{ font: 'text', code: WIN.get(ch), width: null, ch }];
  if (SYMBOL.has(ch)) {
    const [code, width] = SYMBOL.get(ch);
    return [{ font: 'F3', code, width }];
  }
  if (DINGBATS.has(ch)) {
    const [code, width] = DINGBATS.get(ch);
    return [{ font: 'F4', code, width }];
  }
  if (SHAPES.has(ch)) return [{ shape: SHAPES.get(ch), width: SHAPE_WIDTH }];
  const base = stripMarks(ch);
  if (base && base !== ch && [...base].every((c) => WIN.has(c))) return [...base].map((c) => ({ font: 'text', code: WIN.get(c), width: null, ch: c }));
  return null;
}

export const unprintable = (text) => [...new Set([...cleanText(text)].filter((ch) => !glyphs(ch)))];

export function textRuns(text, bold = false) {
  const runs = [];
  for (const ch of cleanText(text)) {
    for (const g of glyphs(ch) || []) {
      if (g.shape) {
        runs.push({ shape: g.shape, width: g.width });
        continue;
      }
      const font = g.font === 'text' ? (bold ? 'F2' : 'F1') : g.font;
      const width = g.width ?? charWidth(g.ch, bold);
      const last = runs[runs.length - 1];
      if (last && last.font === font) {
        last.codes.push(g.code);
        last.width += width;
      } else {
        runs.push({ font, codes: [g.code], width });
      }
    }
  }
  return runs;
}

export const measure = (text, size, bold = false) => textRuns(text, bold).reduce((w, r) => w + r.width, 0) * size / 1000;

export const num = (v) => String(Math.round(v * 100) / 100);

function escapeCodes(codes) {
  let out = '';
  for (const c of codes) {
    if (c === 40 || c === 41 || c === 92) out += `\\${String.fromCharCode(c)}`;
    else if (c < 32 || c > 126) out += `\\${c.toString(8).padStart(3, '0')}`;
    else out += String.fromCharCode(c);
  }
  return out;
}

const KAPPA = 0.5523;

function circle(cx, cy, r) {
  const k = r * KAPPA;
  return `${num(cx + r)} ${num(cy)} m `
    + `${num(cx + r)} ${num(cy + k)} ${num(cx + k)} ${num(cy + r)} ${num(cx)} ${num(cy + r)} c `
    + `${num(cx - k)} ${num(cy + r)} ${num(cx - r)} ${num(cy + k)} ${num(cx - r)} ${num(cy)} c `
    + `${num(cx - r)} ${num(cy - k)} ${num(cx - k)} ${num(cy - r)} ${num(cx)} ${num(cy - r)} c `
    + `${num(cx + k)} ${num(cy - r)} ${num(cx + r)} ${num(cy - k)} ${num(cx + r)} ${num(cy)} c h `;
}

function shapeOps(shape, x, y, size) {
  const cx = x + (SHAPE_WIDTH / 2000) * size;
  const cy = y + 0.34 * size;
  const line = `${num(0.07 * size)} w `;
  if (shape === 'star' || shape === 'star-open') {
    const outer = 0.4 * size;
    const inner = outer * 0.42;
    let path = '';
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? inner : outer;
      const a = Math.PI / 2 + (i * Math.PI) / 5;
      path += `${num(cx + r * Math.cos(a))} ${num(cy + r * Math.sin(a))} ${i ? 'l' : 'm'} `;
    }
    return `q ${line}0 j ${path}h ${shape === 'star' ? 'f' : 'S'} Q\n`;
  }
  if (shape === 'diamond') {
    const w = 0.28 * size;
    const h = 0.38 * size;
    return `q ${line}0 j ${num(cx)} ${num(cy + h)} m ${num(cx + w)} ${num(cy)} l ${num(cx)} ${num(cy - h)} l ${num(cx - w)} ${num(cy)} l h S Q\n`;
  }
  const r = 0.19 * size;
  if (shape === 'female') {
    const oy = cy + 0.14 * size;
    const bottom = oy - r;
    return `q ${line}${circle(cx, oy, r)}S ${num(cx)} ${num(bottom)} m ${num(cx)} ${num(bottom - 0.3 * size)} l `
      + `${num(cx - 0.14 * size)} ${num(bottom - 0.15 * size)} m ${num(cx + 0.14 * size)} ${num(bottom - 0.15 * size)} l S Q\n`;
  }
  const ox = cx - 0.08 * size;
  const oy = cy - 0.08 * size;
  const d = r * Math.SQRT1_2;
  const tip = [cx + 0.3 * size, cy + 0.3 * size];
  return `q ${line}${circle(ox, oy, r)}S ${num(ox + d)} ${num(oy + d)} m ${num(tip[0])} ${num(tip[1])} l `
    + `${num(tip[0] - 0.18 * size)} ${num(tip[1])} m ${num(tip[0])} ${num(tip[1])} l ${num(tip[0])} ${num(tip[1] - 0.18 * size)} l S Q\n`;
}

export function scissorsOps(cx, cy, size, angle = 0) {
  const a = (angle * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const gx = 0.48 * size;
  const gy = 0.345 * size;
  const ox = cx - (cos * gx - sin * gy);
  const oy = cy - (sin * gx + cos * gy);
  return `BT /F4 ${num(size)} Tf ${num(cos)} ${num(sin)} ${num(-sin)} ${num(cos)} ${num(ox)} ${num(oy)} Tm (${escapeCodes([34])}) Tj ET\n`;
}

export function textOps(text, x, y, size, bold = false) {
  let ops = '';
  let cx = x;
  for (const run of textRuns(text, bold)) {
    if (run.shape) ops += shapeOps(run.shape, cx, y, size);
    else ops += `BT /${run.font} ${num(size)} Tf ${num(cx)} ${num(y)} Td (${escapeCodes(run.codes)}) Tj ET\n`;
    cx += (run.width * size) / 1000;
  }
  return ops;
}

const ascii = (s) => {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
};

const utf16Hex = (s) => `<FEFF${[...s].map((ch) => {
  const code = ch.codePointAt(0);
  if (code < 0x10000) return code.toString(16).padStart(4, '0');
  const v = code - 0x10000;
  return [0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff)].map((u) => u.toString(16)).join('');
}).join('').toUpperCase()}>`;

export class Pdf {
  constructor({ title = '', width = A4_MM[0] * MM, height = A4_MM[1] * MM } = {}) {
    this.objects = [null];
    this.width = width;
    this.height = height;
    this.title = title;
    this.catalogId = this.reserve();
    this.pagesId = this.reserve();
    this.fontIds = {
      F1: this.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'),
      F2: this.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'),
      F3: this.add('<< /Type /Font /Subtype /Type1 /BaseFont /Symbol >>'),
      F4: this.add('<< /Type /Font /Subtype /Type1 /BaseFont /ZapfDingbats >>'),
    };
    this.pageIds = [];
    this.images = new Map();
  }

  reserve() {
    this.objects.push(null);
    return this.objects.length - 1;
  }

  add(body, id = this.reserve()) {
    this.objects[id] = body;
    return id;
  }

  image(key, { bytes, width, height }) {
    if (!this.images.has(key)) {
      const id = this.add({ dict: `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, stream: bytes });
      this.images.set(key, { id, name: `Im${id}` });
    }
    return this.images.get(key).name;
  }

  page(content, imageNames = []) {
    const contentId = this.add({ dict: '<<', stream: ascii(content) });
    const fonts = Object.entries(this.fontIds).map(([name, id]) => `/${name} ${id} 0 R`).join(' ');
    const byName = new Map([...this.images.values()].map((img) => [img.name, img.id]));
    const xobjects = [...new Set(imageNames)].map((name) => `/${name} ${byName.get(name)} 0 R`).join(' ');
    const resources = `<< /Font << ${fonts} >>${xobjects ? ` /XObject << ${xobjects} >>` : ''} >>`;
    this.pageIds.push(this.add(`<< /Type /Page /Parent ${this.pagesId} 0 R /MediaBox [0 0 ${num(this.width)} ${num(this.height)}] /Resources ${resources} /Contents ${contentId} 0 R >>`));
  }

  output() {
    this.add(`<< /Type /Catalog /Pages ${this.pagesId} 0 R >>`, this.catalogId);
    this.add(`<< /Type /Pages /Kids [${this.pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${this.pageIds.length} >>`, this.pagesId);
    const infoId = this.add(`<< /Title ${utf16Hex(this.title)} /Producer (Binder Tracker) /Creator (bindertracker.co.uk) >>`);
    const parts = [new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])];
    let offset = parts[0].length;
    const offsets = [];
    const push = (bytes) => {
      parts.push(bytes);
      offset += bytes.length;
    };
    for (let id = 1; id < this.objects.length; id++) {
      offsets[id] = offset;
      const body = this.objects[id];
      if (typeof body === 'string') {
        push(ascii(`${id} 0 obj\n${body}\nendobj\n`));
      } else {
        push(ascii(`${id} 0 obj\n${body.dict} /Length ${body.stream.length} >>\nstream\n`));
        push(body.stream);
        push(ascii('\nendstream\nendobj\n'));
      }
    }
    const xref = offset;
    let table = `xref\n0 ${this.objects.length}\n0000000000 65535 f \n`;
    for (let id = 1; id < this.objects.length; id++) table += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
    push(ascii(`${table}trailer\n<< /Size ${this.objects.length} /Root ${this.catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
    return parts;
  }
}
