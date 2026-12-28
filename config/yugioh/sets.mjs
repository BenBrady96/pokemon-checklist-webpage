import generated from './generated-sets.json' with { type: 'json' };
import LOGOS from './logos.mjs';
import IMMORTAL_PHOENIX from './coming-soon/immortal-phoenix.mjs';
import HERO_FORCE from './coming-soon/structure-deck-hero-force.mjs';
import MAZE_OF_MACHINES from './coming-soon/maze-of-machines.mjs';
import PRIDE_AND_SOUL from './coming-soon/pride-and-soul.mjs';

export const LIVE = true;

export const ERAS = [
  { name: 'SEVENS & GO RUSH!!', anchor: 'Rise of the Duelist', from: '2020-08-06' },
  { name: 'VRAINS', anchor: 'Code of the Duelist', from: '2017-08-03' },
  { name: 'ARC-V', anchor: 'Duelist Alliance', from: '2014-08-14' },
  { name: 'ZEXAL', anchor: 'Generation Force', from: '2011-08-16' },
  { name: '5D’s', anchor: 'The Duelist Genesis', from: '2008-09-02' },
  { name: 'GX', anchor: 'The Lost Millennium', from: '2005-06-01' },
  { name: 'Duel Monsters', anchor: 'Legend of Blue Eyes White Dragon', from: '2002-01-01' },
];

export const PROMOS = 'Promos';

export const SERIES = [...ERAS.map((e) => e.name), PROMOS];

export const LOGO = 'https://upload.wikimedia.org/wikipedia/commons/2/21/Yu-Gi-Oh%21.png';

export const eraOf = (date) => ERAS.find((e) => date >= e.from)?.name || ERAS.at(-1).name;

const upcoming = (slug, name, code, kind, tcgplayer, guide, extra = {}) => ({
  slug, name, code, syncKey: `Y${code}`, kind, series: eraOf(guide.released), source: 'ygoprodeck', tcgplayer, guide, ...extra,
});

const withLogo = (e) => ({ ...e, ...LOGOS[e.slug] });

export const UPCOMING = [
  upcoming('immortal-phoenix', 'Immortal Phoenix', 'IMPH', 'expansion', [24944], IMMORTAL_PHOENIX),
  upcoming('structure-deck-hero-force-all-foil-edition', 'Structure Deck: HERO Force (All-Foil Edition)', 'SDHF', 'deck', [24960], HERO_FORCE),
  upcoming('maze-of-machines', 'Maze of Machines', 'MZMC', 'expansion', [24965], MAZE_OF_MACHINES),
  upcoming('pride-and-soul', 'Pride and Soul', 'PASO', 'expansion', [], PRIDE_AND_SOUL),
].map(withLogo);

export default generated.map((set) => {
  const soon = UPCOMING.find((e) => e.slug === set.slug);
  return withLogo(soon ? { ...set, guide: soon.guide } : set);
});
