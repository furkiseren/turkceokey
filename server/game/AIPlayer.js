// server/game/AIPlayer.js

class AIPlayer {
  constructor({ analyzer }) {
    if (!analyzer) {
      throw new Error('AIPlayer için analyzer zorunlu');
    }

    this.analyzer = analyzer;
  }

  /**
   * AI için hamle seçer.
   * Şimdilik basit strateji:
   * - Taş çekme kaynağı: drawPile
   * - Atılacak taş: en az faydalı görünen taş
   */
  chooseMove({ player, game }) {
    if (!player || !game) {
      throw new Error('AI move için player ve game zorunlu');
    }

    return {
      drawFrom: 'pile',
      discardTileId: this.chooseDiscardTile(player.hand),
    };
  }

  /**
   * En kötü taşı seçmeye çalışır.
   * Mantık:
   * - Joker / okey atılmaz.
   * - Best meld içinde kullanılan taşlar atılmaz.
   * - Kalan taşlardan en yüksek sayı olan atılır.
   * - Eğer hepsi perde kullanılıyorsa yine joker olmayan en yüksek sayı atılır.
   */
  chooseDiscardTile(hand) {
    const analysis = this.analyzer.analyze(hand);

    const protectedTileIds = new Set();

    for (const meld of analysis.bestMelds) {
      for (const entry of meld.tiles) {
        protectedTileIds.add(entry.tile.id);
      }
    }

    const candidates = hand.filter(tile => {
      return !tile.isOkey && !tile.isFakeJoker && !protectedTileIds.has(tile.id);
    });

    if (candidates.length > 0) {
      return this.getHighestTile(candidates).id;
    }

    const fallbackCandidates = hand.filter(tile => {
      return !tile.isOkey && !tile.isFakeJoker;
    });

    if (fallbackCandidates.length > 0) {
      return this.getHighestTile(fallbackCandidates).id;
    }

    return hand[0]?.id ?? null;
  }

  getHighestTile(tiles) {
    return [...tiles].sort((a, b) => b.number - a.number)[0];
  }
}

module.exports = { AIPlayer };