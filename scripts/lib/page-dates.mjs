import { createHash } from 'node:crypto';

export const DATES_FILE = 'page-dates.json';
const RETRY_WAITS = [2000, 5000, 15000];

const VOLATILE = [
  /<!--daily-->[^]*?<!--\/daily-->/g,
  /<(script|style|svg|dialog|header|footer|noscript)\b[^]*?<\/\1>/g,
];

export function contentHash(html) {
  const head = [/<title>([^<]*)/, /<meta name="description" content="([^"]*)"/].map((re) => re.exec(html)?.[1] || '');
  const body = VOLATILE.reduce((text, re) => text.replace(re, ' '), html.slice(html.indexOf('<body')))
    .replace(/<[^>]+>/g, ' ')
    .replace(/[£€$]\s?[\d.,]+/g, '')
    .replace(/updated \d{1,2} \w+ \d{4}/g, '');
  return createHash('sha1').update([...head, body].join('\n').replace(/\s+/g, ' ')).digest('hex').slice(0, 12);
}

export async function liveDates(siteUrl, { get = fetch, waits = RETRY_WAITS } = {}) {
  for (const wait of [0, ...waits]) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    const res = await get(`${siteUrl}${DATES_FILE}?${Date.now()}`, { signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (res?.status === 404) return {};
    const dates = res?.ok ? await res.json().catch(() => null) : null;
    if (dates) return dates;
  }
  return null;
}

export function datePages(hashes, previous, today) {
  const pages = {};
  for (const [path, hash] of hashes) {
    const [oldHash, oldDate] = previous?.[path] || [];
    pages[path] = [hash, oldHash === hash ? oldDate : previous && today];
  }
  return pages;
}
