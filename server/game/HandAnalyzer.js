// server/game/HandAnalyzer.js

const COLORS = ['red', 'blue', 'black', 'yellow'];

class HandAnalyzer {
  constructor() {}

  /**
   * Ana analiz fonksiyonu.
   * Bir oyuncunun elini analiz eder.
   */
  analyze(hand) {
    const jokers = this.getJokers(hand);
    const normalTiles = this.getNormalTiles(hand);

    const runs = this.findRuns(hand);
    const sets = this.findSets(hand);

    const bestMelds = this.findBestMelds(hand);
    const unusedTiles = this.findUnusedTiles(hand, bestMelds);

    const score = this.calculateMeldScore(bestMelds);

    return {
      jokers: jokers.map(t => t.toJSON()),
      runs: runs.map(m => this.serializeMeld(m)),
      sets: sets.map(m => this.serializeMeld(m)),
      bestMelds: bestMelds.map(m => this.serializeMeld(m)),
      unusedTiles: unusedTiles.map(t => t.toJSON()),
      totalMelds: bestMelds.length,
      score,
      canOpen101: score >= 101,
      normalTileCount: normalTiles.length,
      jokerCount: jokers.length,
    };
  }

  /**
   * Şimdilik hem aktif okey taşını hem sahte jokeri wildcard kabul ediyoruz.
   * Daha sonra klasik Okey kurallarına göre fake joker davranışını ayrılaştırabiliriz.
   */
  isWildcard(tile) {
    return tile.isOkey || tile.isFakeJoker;
  }

  getJokers(hand) {
    return hand.filter(tile => this.isWildcard(tile));
  }

  getNormalTiles(hand) {
    return hand.filter(tile => !this.isWildcard(tile));
  }

  /**
   * RUN / SERİ:
   * Aynı renk, ardışık sayı, minimum 3 taş.
   *
   * Örnek:
   * red-3, red-4, red-5
   * red-3, joker, red-5
   */
  findRuns(hand) {
    const runs = [];
    const normalTiles = this.getNormalTiles(hand);
    const jokers = this.getJokers(hand);

    for (const color of COLORS) {
      const colorTiles = normalTiles
        .filter(tile => tile.color === color)
        .sort((a, b) => a.number - b.number);

      for (let start = 1; start <= 11; start++) {
        for (let length = 3; length <= 5; length++) {
          const end = start + length - 1;

          if (end > 13) continue;

          const result = this.tryBuildRun(
            colorTiles,
            jokers,
            color,
            start,
            end
          );

          if (result) {
            runs.push(result);
          }
        }
      }
    }

    return this.removeDuplicateMelds(runs);
  }

  tryBuildRun(colorTiles, jokers, color, start, end) {
    const meldTiles = [];
    const usedTileIds = new Set();
    let jokerIndex = 0;

    for (let number = start; number <= end; number++) {
      const tile = colorTiles.find(
        t => t.number === number && !usedTileIds.has(t.id)
      );

      if (tile) {
        meldTiles.push({
          tile,
          as: {
            color: tile.color,
            number: tile.number,
          },
          isSubstitution: false,
        });

        usedTileIds.add(tile.id);
      } else {
        const joker = jokers[jokerIndex];

        if (!joker) {
          return null;
        }

        meldTiles.push({
          tile: joker,
          as: {
            color,
            number,
          },
          isSubstitution: true,
        });

        jokerIndex++;
      }
    }

    if (meldTiles.length < 3) return null;

    return {
      type: 'run',
      tiles: meldTiles,
      score: this.calculateSingleMeldScore(meldTiles),
    };
  }

  /**
   * SET / GRUP:
   * Aynı sayı, farklı renk, minimum 3 taş.
   *
   * Örnek:
   * red-7, blue-7, black-7
   * red-7, blue-7, joker
   */
  findSets(hand) {
    const sets = [];
    const normalTiles = this.getNormalTiles(hand);
    const jokers = this.getJokers(hand);

    for (let number = 1; number <= 13; number++) {
      const tilesWithNumber = normalTiles.filter(
        tile => tile.number === number
      );

      const byColor = new Map();

      for (const tile of tilesWithNumber) {
        if (!byColor.has(tile.color)) {
          byColor.set(tile.color, tile);
        }
      }

      const existingTiles = [...byColor.values()];
      const missingColors = COLORS.filter(color => !byColor.has(color));

      // Normal 3'lü veya 4'lü set
      if (existingTiles.length >= 3) {
        sets.push({
          type: 'set',
          tiles: existingTiles.map(tile => ({
            tile,
            as: {
              color: tile.color,
              number: tile.number,
            },
            isSubstitution: false,
          })),
          score: this.calculateSingleMeldScore(
            existingTiles.map(tile => ({
              tile,
              as: {
                color: tile.color,
                number: tile.number,
              },
              isSubstitution: false,
            }))
          ),
        });
      }

      // Joker ile tamamlanabilen set
      for (let targetSize = 3; targetSize <= 4; targetSize++) {
        const neededJokers = targetSize - existingTiles.length;

        if (
          neededJokers > 0 &&
          neededJokers <= jokers.length &&
          existingTiles.length >= 2
        ) {
          const meldTiles = existingTiles.map(tile => ({
            tile,
            as: {
              color: tile.color,
              number: tile.number,
            },
            isSubstitution: false,
          }));

          for (let i = 0; i < neededJokers; i++) {
            meldTiles.push({
              tile: jokers[i],
              as: {
                color: missingColors[i],
                number,
              },
              isSubstitution: true,
            });
          }

          sets.push({
            type: 'set',
            tiles: meldTiles,
            score: this.calculateSingleMeldScore(meldTiles),
          });
        }
      }
    }

    return this.removeDuplicateMelds(sets);
  }

  /**
   * En iyi perleri seçer.
   *
   * Şimdilik greedy yaklaşım:
   * - yüksek skorlu perleri önce seçer
   * - aynı taş iki farklı perde kullanılamaz
   *
   * Bu tam optimal çözüm değildir ama oyun prototipi için sağlam başlangıçtır.
   */
  findBestMelds(hand) {
    const allMelds = [
      ...this.findRuns(hand),
      ...this.findSets(hand),
    ];

    allMelds.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.tiles.length - a.tiles.length;
    });

    const selected = [];
    const usedTileIds = new Set();

    for (const meld of allMelds) {
      const hasConflict = meld.tiles.some(entry =>
        usedTileIds.has(entry.tile.id)
      );

      if (hasConflict) continue;

      selected.push(meld);

      for (const entry of meld.tiles) {
        usedTileIds.add(entry.tile.id);
      }
    }

    return selected;
  }

  findUnusedTiles(hand, melds) {
    const usedTileIds = new Set();

    for (const meld of melds) {
      for (const entry of meld.tiles) {
        usedTileIds.add(entry.tile.id);
      }
    }

    return hand.filter(tile => !usedTileIds.has(tile.id));
  }

  /**
   * 101 açılış puanı.
   * Sadece seçilmiş perlerin puanını hesaplar.
   */
  calculateMeldScore(melds) {
    return melds.reduce((total, meld) => {
      return total + this.calculateSingleMeldScore(meld.tiles);
    }, 0);
  }

  calculateSingleMeldScore(meldTiles) {
    return meldTiles.reduce((total, entry) => {
      return total + entry.as.number;
    }, 0);
  }

  canOpen101(hand) {
    const bestMelds = this.findBestMelds(hand);
    const score = this.calculateMeldScore(bestMelds);

    return score >= 101;
  }

  /**
   * Aynı perlerin tekrar tekrar dönmesini engeller.
   */
  removeDuplicateMelds(melds) {
    const seen = new Set();
    const unique = [];

    for (const meld of melds) {
      const key = meld.tiles
        .map(entry => `${entry.as.color}-${entry.as.number}`)
        .sort()
        .join('|');

      const fullKey = `${meld.type}:${key}`;

      if (!seen.has(fullKey)) {
        seen.add(fullKey);
        unique.push(meld);
      }
    }

    return unique;
  }

  serializeMeld(meld) {
    return {
      type: meld.type,
      score: meld.score,
      tiles: meld.tiles.map(entry => ({
        tile: entry.tile.toJSON(),
        as: entry.as,
        isSubstitution: entry.isSubstitution,
      })),
    };
  }
}

module.exports = { HandAnalyzer };