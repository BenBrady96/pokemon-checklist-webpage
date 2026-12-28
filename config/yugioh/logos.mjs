const konami = (path, logoFile) => ({ logoFrom: `https://img.yugioh-card.com/${path}`, logoFile });
const photo = (product, logoFile) => ({ logoFrom: `https://tcgplayer-cdn.tcgplayer.com/product/${product}_in_1000x1000.jpg`, logoFile });

export default {
  'immortal-phoenix': konami('en/wp-content/uploads/2026/09/IMPH_foil_550.png', 'immortal-phoenix'),
  'structure-deck-hero-force-all-foil-edition': konami('en/wp-content/uploads/2026/11/SDHF_Tuck_550.png', 'structure-deck-hero-force-all-foil-edition'),
  'maze-of-machines': konami('en/wp-content/uploads/2026/10/msmc_display-550.png', 'maze-of-machines'),
  'pride-and-soul': konami('en/wp-content/uploads/2026/12/PASO_550.png', 'pride-and-soul'),
  'legendary-5ds-decks': konami('eu/wp-content/uploads/2025/07/L5DD-Tuck-01-EN.webp', 'legendary-5ds-decks'),
  'yu-gi-oh-championship-series-2025-prize-cards': konami('eu/wp-content/uploads/2022/06/YCS-logo.webp', 'yu-gi-oh-championship-series'),
  'quarter-century-bonanza': konami('eu/wp-content/uploads/2024/07/RA03-Foil-Stack-EN.webp', 'quarter-century-bonanza'),
  '25th-anniversary-tin-dueling-mirrors': photo(544442, '25th-anniversary-tin-dueling-mirrors'),
  '25th-anniversary-ultimate-kaiba-set': photo(530853, '25th-anniversary-ultimate-kaiba-set'),
  '2-player-starter-set': photo(509131, '2-player-starter-set'),
  'speed-duel-tournament-pack-1': photo(244732, 'speed-duel-tournament-pack-1'),
  'master-collection-volume-1': photo(173430, 'master-collection-volume-1'),
};
