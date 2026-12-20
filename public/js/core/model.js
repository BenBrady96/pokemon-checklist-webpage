export const TIER_DEFS = [
  { id: 'standard', name: 'Standard Set', label: 'Standard' },
  { id: 'master', name: 'Master Set', label: 'Master' },
  { id: 'grand', name: 'Grand Master Set', label: 'Grand Master' },
];
const TIER_RANK = new Map(TIER_DEFS.map((t, i) => [t.id, i]));

export const normalize = (s) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[‘’]/g, "'").toLowerCase();

export const cardImageUrl = ({ imageBase, imageId, remoteBase, remoteId, remoteSizes }, size = 'sm') => {
  if (!remoteId) return `${imageBase}/${size}/${imageId}.webp`;
  if (remoteSizes) return `${remoteBase}/${remoteSizes[size === 'lg' ? 'lg' : 'sm']}/${remoteId}`;
  return `${remoteBase}/${remoteId}/${size === 'lg' ? 'high' : 'low'}.webp`;
};

const fill = (template, fields) => template.replace(/\{(\w+)\}/g, (_, key) => fields[key] ?? '');

const capitalise = (s) => `${s[0].toUpperCase()}${s.slice(1)}`;

function matcher(match = {}) {
  const sections = match.section && new Set([].concat(match.section));
  const rarities = match.rarity && new Set([].concat(match.rarity));
  return (card) => (!sections || sections.has(card.section)) && (!rarities || rarities.has(card.rarity));
}

export function sectionOrder(ids, saved) {
  if (!Array.isArray(saved)) return ids;
  const known = new Set(ids);
  const out = [...new Set(saved.filter((id) => known.has(id)))];
  ids.forEach((id, i) => {
    if (!out.includes(id)) out.splice(i ? out.indexOf(ids[i - 1]) + 1 : 0, 0, id);
  });
  return out;
}

function tierVisibility(tiers) {
  let shown = null;
  for (const t of tiers) {
    t.visible = t.cards.length > (shown ? shown.cards.length : 0);
    if (t.visible) shown = t;
    t.as = shown;
  }
  const first = tiers.find((t) => t.visible) || tiers.at(-1);
  first.visible = true;
  for (const t of tiers) t.as ||= first;
}

export function buildCollection(raw, { game, colors = {}, imageBase = '', remote = null, logo = null }) {
  const rarityById = new Map(game.RARITIES.map((r) => [r.id, r]));
  for (const r of raw.rarities || []) rarityById.set(r.id, { ...rarityById.get(r.id), ...r });
  const display = { ...game.DISPLAY, ...raw.display };
  const sections = raw.sections.map((s) => ({ ...s, display: { ...display, ...s.display } }));
  const sectionById = new Map(sections.map((s) => [s.id, s]));
  const sectionIds = sections.map((s) => s.id);
  const searchAliases = raw.searchAliases || {};

  const rawById = new Map(raw.cards.map((c) => [c.id, c]));
  const cards = raw.cards.map((c) => {
    const section = sectionById.get(c.section);
    const rarity = rarityById.get(c.rarity);
    if (!section) throw new Error(`${raw.id}: card ${c.id} is in unknown section "${c.section}"`);
    if (!rarity) throw new Error(`${raw.id}: card ${c.id} has unknown rarity "${c.rarity}"`);
    const base = c.base ? rawById.get(c.base) : null;
    const fields = {
      num: c.num, printed: c.printed, code: c.code, name: c.name, badge: c.badge || '', set: c.setName || raw.name,
      baseName: base?.name || '', basePrinted: base?.printed || '',
    };
    const fmt = { ...section.display, ...c.display };
    const typed = rarity.typed && c.type;
    const variantText = c.print || (c.variant && c.variant !== rarity.name ? c.variant : '');
    const words = [
      c.num, /^\d+$/.test(c.num) ? String(Number(c.num)) : '', c.code, c.printed, c.name,
      searchAliases[c.name] || '', rarity.name, c.rarity, section.name, c.note || '', c.keywords || '',
    ];
    if (c.variant) words.push(c.variant);
    if (c.print) words.push(c.print);
    return {
      ...c,
      imageId: c.img || c.id,
      rarityName: typed ? `${capitalise(c.type)} Energy` : rarity.name,
      rarityShort: `${rarity.short || rarity.name}${variantText ? ` · ${variantText}` : ''}`,
      variantText,
      rarityIcon: typed ? `e-${c.type}` : rarity.icon,
      rarityAbbr: rarity.abbr || '',
      rarityTone: rarity.tone || '',
      wide: !typed && Boolean(rarity.wide),
      foil: c.foil ?? Boolean(rarity.foil),
      label: `${fill(fmt.label, fields)} ${c.name}, ${rarity.name}${variantText ? `, ${variantText}` : ''}`,
      numberText: fill(fmt.number, fields),
      listText: fill(fmt.list, fields),
      chipText: fill(fmt.chip, fields),
      pocketText: fill(fmt.pocket, fields),
      searchQuery: fill(fmt.search, fields),
      search: ` ${normalize(words.join(' ')).replace(/[()]/g, ' ')} `,
    };
  });
  const cardById = new Map(cards.map((c) => [c.id, c]));
  const ids = new Set();
  for (const c of cards) {
    if (ids.has(c.id)) throw new Error(`${raw.id}: duplicate card id ${c.id}`);
    ids.add(c.id);
  }

  const usedRarities = new Set(cards.map((c) => c.rarity));
  const rarities = [...rarityById.values()].filter((r) => usedRarities.has(r.id))
    .sort((a, b) => (a.last || 0) - (b.last || 0) || a.rank - b.rank);

  const tiers = TIER_DEFS.map((def, rank) => {
    const tierSections = sections.filter((s) => TIER_RANK.get(s.tier) <= rank);
    const sectionIds = new Set(tierSections.map((s) => s.id));
    return { ...def, rank, sections: tierSections, sectionIds, cards: cards.filter((c) => sectionIds.has(c.section)) };
  });
  tierVisibility(tiers);
  const visibleTiers = tiers.filter((t) => t.visible);
  const single = visibleTiers.length === 1;
  if (single) Object.assign(visibleTiers[0], { name: 'Set', label: 'All cards' });
  const tierById = new Map(tiers.map((t) => [t.id, t]));
  const defaultTier = (tierById.get(raw.defaultTier) || tierById.get('grand')).as.id;
  const getTier = (id) => (tierById.get(id) || tierById.get(defaultTier)).as;

  const groups = (raw.groups || sections.map((s) => ({ id: s.id, name: s.name, match: { section: s.id } })))
    .filter((g) => g.id !== 'set')
    .concat({ id: 'set', name: 'Set' })
    .map((g) => ({ ...g, test: matcher(g.match) }));
  const jumps = raw.jumps || sections.map((s) => ({ id: s.id, label: s.short || s.name }));

  const codes = new Map();
  for (const c of cards) if (c.code) codes.set(c.code.toUpperCase(), c.id);
  const sparseCodes = new Set(cards.filter((c) => c.variant && c.code).map((c) => c.code.replace(/\d+$/, '').toUpperCase()));

  return {
    ...raw,
    game,
    sections,
    sectionById,
    rarities,
    rarityById,
    cards,
    cardById,
    cardCount: raw.cardCount ?? cards.filter((c) => !c.variant).length,
    cardsBySection: new Map(sections.map((s) => [s.id, cards.filter((c) => c.section === s.id)])),
    sectionOrder: (saved) => sectionOrder(sectionIds, saved),
    arrangeSections(list, saved, key = (item) => item.id) {
      const rank = new Map(sectionOrder(sectionIds, saved).map((id, i) => [id, i]));
      const at = (item) => rank.get(key(item)) ?? rank.size;
      return [...list].sort((a, b) => at(a) - at(b));
    },
    tiers,
    visibleTiers,
    single,
    defaultTier,
    getTier,
    inTier: (card, tierId) => getTier(tierId).sectionIds.has(card.section),
    lowestTier: (sectionId) => visibleTiers.find((t) => t.sectionIds.has(sectionId)),
    groups,
    jumps,
    codes,
    sparseCodes,
    quickAdd: raw.quickAdd || {},
    info: raw.info || {},
    maxIdx: cards.reduce((m, c) => (c.idx == null ? m : Math.max(m, c.idx)), -1),
    logoUrl: logo,
    hasImage: (card) => Object.hasOwn(colors, card.imageId),
    imageColor: (card, fallback = '#6a6f8f') => colors[card.imageId] || fallback,
    remoteBase: remote?.base || null,
    remoteSizes: remote?.sizes || null,
    remoteImageId: (card) => remote?.ids?.[card.imageId] || null,
    imageUrl: (card, size = 'sm') => cardImageUrl({ imageBase, imageId: card.imageId, remoteBase: remote?.base, remoteId: remote?.ids?.[card.imageId], remoteSizes: remote?.sizes }, size),
  };
}
