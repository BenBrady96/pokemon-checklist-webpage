const photo = (product, logoFile, extra = {}) => ({ logoFrom: `https://tcgplayer-cdn.tcgplayer.com/product/${product}_in_1000x1000.jpg`, logoFile, ...extra });
const commons = (path, logoFile) => ({ logoFrom: `https://upload.wikimedia.org/wikipedia/commons/${path}`, logoFile });
const PROMO_STAR = { logoFrom: 'https://assets.tcgdex.net/univ/swsh/swshp/symbol.webp', logoFile: 'black-star-promos' };
const MCDONALDS = commons('3/36/McDonald%27s_Golden_Arches.svg', 'mcdonalds');
const BURGER_KING = commons('4/4b/Burger_King_logo_%281999%E2%80%932020%29.svg', 'burger-king');
const POKE_BALL = commons('5/53/Pok%C3%A9_Ball_icon.svg', 'poke-ball');

const WORLDS_BOXES = { 2024: 616299, 2023: 532028, 2022: 475656, 2019: 200135, 2018: 181129, 2017: 175265, 2016: 170458, 2013: 645309 };

export default {
  '30th-celebration': photo(696613, '30th-celebration'),
  'delta-reign': photo(712099, 'delta-reign'),
  'flowing-fists': photo(735046, 'flowing-fists'),
  'temporal-forces': photo(532841, 'temporal-forces'),
  'dragon-majesty': photo(173392, 'dragon-majesty'),
  'shining-legends': photo(155880, 'shining-legends'),
  'my-first-battle': photo(520781, 'my-first-battle'),
  ...Object.fromEntries(Object.entries(WORLDS_BOXES).map(([year, product]) => [`world-championships-decks-${year}`, photo(product, `world-championships-decks-${year}`)])),
  ...Object.fromEntries([2015, 2014, 2012, 2011, 2010, 2009, 2008, 2007, 2006, 2005, 2004].map((year) => [`world-championships-decks-${year}`, photo(616299, 'world-championships')])),

  'me-black-star-promos': PROMO_STAR,
  'sv-black-star-promos': PROMO_STAR,
  'me-energy': photo(656263, 'me-energy'),
  'sv-energy': photo(475425, 'sv-energy'),
  ...Object.fromEntries([2026, 2019, 2018, 2017, 2016, 2015, 2014, 2012, 2011].map((year) => [`mcdonalds-collection-${year}`, MCDONALDS])),
  'burger-king-collection-2009': BURGER_KING,
  'burger-king-collection-2008': BURGER_KING,
  'countdown-calendar': POKE_BALL,
  'poke-card-creator-pack': POKE_BALL,
  'best-of-game': POKE_BALL,

  'valentines-2027': photo(735297, 'valentines-2027'),
  'battle-academy-2024': photo(265253, 'battle-academy'),
  'battle-academy-2022': photo(265253, 'battle-academy'),
  'battle-academy-2020': photo(265253, 'battle-academy'),
  'trick-or-trade-2024': photo(579930, 'trick-or-trade-2024'),
  'trick-or-trade-2023': photo(505945, 'trick-or-trade-2023'),
  'trick-or-trade-2022': photo(280301, 'trick-or-trade-2022'),
  'play-pokemon-prize-pack': photo(482138, 'play-pokemon-prize-pack', { logoOutline: true }),
  'pokemon-tcg-classic': photo(518886, 'pokemon-tcg-classic'),
  'pikachu-world-collection': photo(161757, 'pikachu-world-collection'),
  'mcdonalds-dragon-discovery-2024': photo(615609, 'mcdonalds-dragon-discovery-2024'),
  'mcdonalds-match-battle-2023': photo(282530, 'mcdonalds-match-battle'),
  'mcdonalds-match-battle-2022': photo(282530, 'mcdonalds-match-battle'),
  'mcdonalds-collection-2021': photo(232748, 'mcdonalds-collection-2021'),

  'sm-trainer-kit-alolan-sandslash-alolan-ninetales': photo(162111, 'sm-trainer-kit-alolan-sandslash-alolan-ninetales'),
  'sm-trainer-kit-alolan-raichu': photo(152815, 'sm-trainer-kit-alolan-raichu'),
  'sm-trainer-kit-lycanroc': photo(152815, 'sm-trainer-kit-alolan-raichu'),
  'xy-trainer-kit-pikachu-libre': photo(118797, 'xy-trainer-kit-pikachu-libre'),
  'xy-trainer-kit-suicune': photo(118797, 'xy-trainer-kit-pikachu-libre'),
  'xy-trainer-kit-latias': photo(98317, 'xy-trainer-kit-latias'),
  'xy-trainer-kit-latios': photo(98317, 'xy-trainer-kit-latias'),
  'xy-trainer-kit-bisharp': photo(97792, 'xy-trainer-kit-bisharp'),
  'xy-trainer-kit-wigglytuff': photo(97792, 'xy-trainer-kit-bisharp'),
  'xy-trainer-kit-noivern': photo(97728, 'xy-trainer-kit-noivern'),
  'xy-trainer-kit-sylveon': photo(97728, 'xy-trainer-kit-noivern'),
  'bw-trainer-kit-excadrill': photo(98640, 'bw-trainer-kit'),
  'bw-trainer-kit-zoroark': photo(98640, 'bw-trainer-kit'),
  'hgss-trainer-kit-gyarados': photo(98731, 'hgss-trainer-kit'),
  'hgss-trainer-kit-raichu': photo(98731, 'hgss-trainer-kit'),
  'dp-trainer-kit-lucario': photo(98949, 'dp-trainer-kit'),
  'dp-trainer-kit-manaphy': photo(98949, 'dp-trainer-kit'),
  'ex-trainer-kit-2-minun': photo(98951, 'ex-trainer-kit-2'),
  'ex-trainer-kit-2-plusle': photo(98951, 'ex-trainer-kit-2'),
  'ex-trainer-kit-latias': photo(98950, 'ex-trainer-kit'),
  'ex-trainer-kit-latios': photo(98950, 'ex-trainer-kit'),
};
