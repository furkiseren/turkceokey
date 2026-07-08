// server/game/RackAnalyzer.js

const DEFAULT_SLOT_COUNT = 42;

class RackAnalyzer {
  normalizeSlots(slots) {
    if (!Array.isArray(slots)) {
      return Array(DEFAULT_SLOT_COUNT).fill(null);
    }

    const normalized = slots.slice(0, DEFAULT_SLOT_COUNT);

    while (normalized.length < DEFAULT_SLOT_COUNT) {
      normalized.push(null);
    }

    return normalized.map(value => value || null);
  }

  analyze({ slots, hand, mode = 'classic', okeyTile = null }) {
    const normalizedSlots = this.normalizeSlots(slots);
    const tileMap = new Map();

    for (const tile of hand || []) {
      tileMap.set(tile.id, tile);
    }

    const groups = [];
    let currentGroup = [];

    normalizedSlots.forEach((tileId, slotIndex) => {
      if (!tileId) {
        if (currentGroup.length > 0) {
          groups.push(this.analyzeGroup(currentGroup, mode, okeyTile));
          currentGroup = [];
        }

        return;
      }

      const tile = tileMap.get(tileId);

      if (!tile) {
        if (currentGroup.length > 0) {
          groups.push(this.analyzeGroup(currentGroup, mode, okeyTile));
          currentGroup = [];
        }

        return;
      }

      currentGroup.push({
        tile,
        slotIndex,
      });
    });

    if (currentGroup.length > 0) {
      groups.push(this.analyzeGroup(currentGroup, mode, okeyTile));
    }

    const validGroups = groups.filter(group => group.isValid);
    const invalidGroups = groups.filter(group => !group.isValid && group.kind !== 'single');

    const validPerGroups = groups.filter(group => {
      return group.isValid && (group.kind === 'run' || group.kind === 'set');
    });

    const pairGroups = groups.filter(group => {
      return group.isValid && group.kind === 'pair';
    });

    const score = validPerGroups.reduce((sum, group) => {
      return sum + (group.score || 0);
    }, 0);

    const averageScore = validPerGroups.reduce((sum, group) => {
      return sum + (group.averageScore || 0);
    }, 0);

    return {
      mode,
      groups,
      validGroups,
      invalidGroups,

      validPerCount: validPerGroups.length,
      invalidGroupCount: invalidGroups.length,
      pairCount: pairGroups.length,

      score,
      totalScore: score,
      averageScore,
      canOpen101: mode === '101' && score >= 101,
      canOpen101ByAverage: mode === '101' && averageScore >= 34,

      normalTileCount: (hand || []).filter(tile => !this.isWildcard(tile)).length,
      jokerCount: (hand || []).filter(tile => this.isWildcard(tile)).length,
    };
  }

  analyzeGroup(entries, mode = 'classic', okeyTile = null) {
    const tiles = entries.map(entry => entry.tile);

    if (tiles.length === 0) {
      return this.createGroup({
        kind: 'empty',
        isValid: false,
        entries,
        score: 0,
        reason: 'Boş grup',
      });
    }

    if (tiles.length === 1) {
      return this.createGroup({
        kind: 'single',
        isValid: false,
        entries,
        score: this.tileScore(tiles[0]),
        reason: 'Tek taş',
      });
    }

    const pair = this.checkPair(entries, okeyTile);

    if (pair.isValid) {
      return pair;
    }

    const run = this.checkRun(entries, mode, okeyTile);
    const set = this.checkSet(entries, okeyTile);

    if (run.isValid && set.isValid) {
      return run.score >= set.score ? run : set;
    }

    if (run.isValid) return run;
    if (set.isValid) return set;

    return this.createGroup({
      kind: 'invalid',
      isValid: false,
      entries,
      score: 0,
      reason: 'Geçerli seri, set veya çift değil',
    });
  }

  checkRun(entries, mode = 'classic', okeyTile = null) {
    const tiles = entries.map(entry => this.getAnalysisTile(entry.tile, okeyTile));
    const normalTiles = tiles.filter(tile => !this.isWildcard(tile));

    if (tiles.length < 3) {
      return this.createGroup({
        kind: 'run',
        isValid: false,
        entries,
        score: 0,
        reason: 'Seri için en az 3 taş gerekli',
      });
    }

    if (normalTiles.length === 0) {
      const numbers = Array.from({ length: tiles.length }, (_, index) => index + 1);

      return this.createGroup({
        kind: 'run',
        isValid: true,
        entries,
        score: numbers.reduce((sum, number) => sum + number, 0),
        averageScore: this.calculateRunAverageScore(numbers),
        numbers,
      });
    }

    const color = normalTiles[0].color;

    if (!color || normalTiles.some(tile => tile.color !== color)) {
      return this.createGroup({
        kind: 'run',
        isValid: false,
        entries,
        score: 0,
        reason: 'Seride tüm normal taşlar aynı renk olmalı',
      });
    }

    const candidates = this.getRunNumberCandidates(tiles.length, mode);

    for (const numbers of candidates) {
      let possible = true;
      const usedNumbers = new Set();

      for (let index = 0; index < tiles.length; index++) {
        const expectedNumber = numbers[index];
        const tile = tiles[index];

        if (this.isWildcard(tile)) {
          continue;
        }

        if (tile.number !== expectedNumber) {
          possible = false;
          break;
        }

        if (usedNumbers.has(tile.number)) {
          possible = false;
          break;
        }

        usedNumbers.add(tile.number);
      }

      if (possible) {
        return this.createGroup({
          kind: 'run',
          isValid: true,
          entries,
          score: numbers.reduce((sum, number) => sum + number, 0),
          averageScore: this.calculateRunAverageScore(numbers),
          color,
          numbers,
        });
      }
    }

    return this.createGroup({
      kind: 'run',
      isValid: false,
      entries,
      score: 0,
      reason: 'Ardışık seri değil',
    });
  }

  getRunNumberCandidates(length, mode) {
    const candidates = [];

    for (let start = 1; start <= 13 - length + 1; start++) {
      candidates.push(Array.from({ length }, (_, index) => start + index));
    }

    // Normal Okey'de 12-13-1 geçerli. 101'de özellikle geçersiz kalır.
    if (mode === 'classic') {
      const wrapStart = 15 - length;

      if (wrapStart >= 1 && wrapStart <= 12) {
        const wrapSequence = [];

        for (let number = wrapStart; number <= 13; number++) {
          wrapSequence.push(number);
        }

        wrapSequence.push(1);
        candidates.push(wrapSequence);
      }
    }

    return candidates;
  }

  checkSet(entries, okeyTile = null) {
    const tiles = entries.map(entry => this.getAnalysisTile(entry.tile, okeyTile));
    const normalTiles = tiles.filter(tile => !this.isWildcard(tile));

    if (tiles.length < 3 || tiles.length > 4) {
      return this.createGroup({
        kind: 'set',
        isValid: false,
        entries,
        score: 0,
        reason: 'Set 3 veya 4 taş olmalı',
      });
    }

    if (normalTiles.length === 0) {
      return this.createGroup({
        kind: 'set',
        isValid: true,
        entries,
        score: 0,
        averageScore: 0,
        number: null,
      });
    }

    const number = normalTiles[0].number;

    if (!number || normalTiles.some(tile => tile.number !== number)) {
      return this.createGroup({
        kind: 'set',
        isValid: false,
        entries,
        score: 0,
        reason: 'Sette tüm normal taşların sayısı aynı olmalı',
      });
    }

    const colors = normalTiles.map(tile => tile.color);
    const uniqueColors = new Set(colors);

    if (uniqueColors.size !== colors.length) {
      return this.createGroup({
        kind: 'set',
        isValid: false,
        entries,
        score: 0,
        reason: 'Sette aynı renkten iki normal taş olamaz',
      });
    }

    return this.createGroup({
      kind: 'set',
      isValid: true,
      entries,
      score: number * tiles.length,
      averageScore: this.calculateSetAverageScore(number, tiles.length),
      number,
    });
  }

  checkPair(entries, okeyTile = null) {
    const tiles = entries.map(entry => this.getAnalysisTile(entry.tile, okeyTile));

    if (tiles.length !== 2) {
      return this.createGroup({
        kind: 'pair',
        isValid: false,
        entries,
        score: 0,
        reason: 'Çift için 2 taş gerekli',
      });
    }

    const [a, b] = tiles;

    if (this.isWildcard(a) && this.isWildcard(b)) {
      return this.createGroup({
        kind: 'pair',
        isValid: true,
        entries,
        score: 0,
      });
    }

    if (this.isWildcard(a) || this.isWildcard(b)) {
      const normalTile = this.isWildcard(a) ? b : a;

      return this.createGroup({
        kind: 'pair',
        isValid: true,
        entries,
        score: this.tileScore(normalTile) * 2,
      });
    }

    const sameTile =
      a.color === b.color &&
      a.number === b.number &&
      !a.isFakeJoker &&
      !b.isFakeJoker;

    if (!sameTile) {
      return this.createGroup({
        kind: 'pair',
        isValid: false,
        entries,
        score: 0,
        reason: 'Çift aynı renk ve aynı sayı olmalı',
      });
    }

    return this.createGroup({
      kind: 'pair',
      isValid: true,
      entries,
      score: a.number * 2,
    });
  }

  canFinishClassic({ slots, hand, allowNoDiscard = false, okeyTile = null } = {}) {
    const analysis = this.analyze({
      slots,
      hand,
      mode: 'classic',
      okeyTile,
    });

    const normalizedSlots = this.normalizeSlots(slots);
    const handIds = new Set((hand || []).map(tile => tile.id));

    const placedTileIds = normalizedSlots.filter(Boolean);
    const placedKnownTileIds = placedTileIds.filter(tileId => handIds.has(tileId));
    const uniquePlacedKnownTileIds = new Set(placedKnownTileIds);

    const allHandTilesPlaced =
      placedKnownTileIds.length === (hand || []).length &&
      uniquePlacedKnownTileIds.size === (hand || []).length;

    if (!allHandTilesPlaced) {
      return {
        canFinish: false,
        reason: 'Eldeki tüm taşlar ıstakaya yerleştirilmemiş',
        analysis,
        discardTileId: null,
        finishType: null,
      };
    }

    const groups = analysis.groups;

    const singleGroups = groups.filter(group => group.kind === 'single');
    const invalidGroups = groups.filter(
      group => !group.isValid && group.kind !== 'single'
    );

    if (invalidGroups.length > 0) {
      return {
        canFinish: false,
        reason: 'Geçersiz per veya grup var',
        analysis,
        discardTileId: null,
        finishType: null,
      };
    }

    if (singleGroups.length > 1) {
      return {
        canFinish: false,
        reason: 'Bitmek için en fazla 1 boşa çıkan taş olabilir',
        analysis,
        discardTileId: null,
        finishType: null,
      };
    }

    if (!allowNoDiscard && singleGroups.length !== 1) {
      return {
        canFinish: false,
        reason: 'Normal Okey’de bitmek için elinde perlerin dışında atılacak 1 fazla taş olmalı',
        analysis,
        discardTileId: null,
        finishType: null,
      };
    }

    const discardTileId =
      singleGroups.length === 1
        ? singleGroups[0].tiles[0]?.tile?.id ?? null
        : null;

    const finishGroups = groups.filter(group => group.kind !== 'single');

    const normalPerFinish =
      finishGroups.length > 0 &&
      finishGroups.every(
        group => group.isValid && (group.kind === 'run' || group.kind === 'set')
      );

    const pairFinish =
      finishGroups.length === 7 &&
      finishGroups.every(group => group.isValid && group.kind === 'pair');

    if (!normalPerFinish && !pairFinish) {
      return {
        canFinish: false,
        reason: 'El normal bitişe veya çift bitişe uygun değil',
        analysis,
        discardTileId: null,
        finishType: null,
      };
    }

    return {
      canFinish: true,
      reason: pairFinish ? 'Çift bitiş geçerli' : 'Normal bitiş geçerli',
      analysis,
      discardTileId,
      finishType: pairFinish ? 'pair' : 'normal',
    };
  }

  createGroup({
    kind,
    isValid,
    entries,
    score = 0,
    averageScore = 0,
    reason = null,
    color = null,
    number = null,
    numbers = null,
  }) {
    return {
      kind,
      isValid,
      tiles: entries.map(entry => this.serializeEntry(entry)),
      score,
      averageScore,
      reason,
      color,
      number,
      numbers,
    };
  }

  serializeEntry(entry) {
    return {
      slotIndex: entry.slotIndex,
      tile: this.serializeTile(entry.tile),
      isWildcard: this.isWildcard(entry.tile),
    };
  }

  serializeTile(tile) {
    if (!tile) return null;

    if (typeof tile.toJSON === 'function') {
      return tile.toJSON();
    }

    return {
      id: tile.id,
      color: tile.color ?? null,
      number: tile.number ?? null,
      isFakeJoker: Boolean(tile.isFakeJoker),
      isOkey: Boolean(tile.isOkey),
    };
  }


  getAnalysisTile(tile, okeyTile = null) {
    if (!tile) return tile;

    // Sahte okey, gerçek hayattaki gibi okey taşının normal değerini temsil eder.
    // Bu yüzden wildcard değildir; okeyin renk/sayısı hangi taşsa o taş gibi analiz edilir.
    if (tile.isFakeJoker && okeyTile?.color && okeyTile?.number) {
      return {
        ...tile,
        color: okeyTile.color,
        number: okeyTile.number,
        isOkey: false,
        isFakeJoker: true,
        actsAsFakeJokerValue: true,
      };
    }

    return tile;
  }

  isWildcard(tile) {
    return Boolean(tile?.isOkey);
  }

  tileScore(tile) {
    if (!tile) return 0;
    if (this.isWildcard(tile)) return 0;
    return Number(tile.number || 0);
  }

  calculateRunAverageScore(numbers) {
    if (!Array.isArray(numbers) || numbers.length === 0) return 0;

    if (numbers.length === 3) {
      return numbers[1] ?? 0;
    }

    const bestMiddle = Math.max(
      ...numbers.slice(0, -2).map((_number, index) => numbers[index + 1] ?? 0)
    );

    if (numbers.length === 4) {
      const bestStart = Math.max(0, numbers.findIndex((_number, index) => {
        return numbers[index + 1] === bestMiddle;
      }) - 1);

      const usedIndexes = new Set([bestStart, bestStart + 1, bestStart + 2]);
      const extraSum = numbers.reduce((sum, number, index) => {
        return usedIndexes.has(index) ? sum : sum + number;
      }, 0);

      return bestMiddle + this.divideExtraForAverage(extraSum);
    }

    const bestStart = Math.max(0, numbers.findIndex((_number, index) => {
      return numbers[index + 1] === bestMiddle;
    }) - 1);

    const usedIndexes = new Set([bestStart, bestStart + 1, bestStart + 2]);
    const sideSum = numbers.reduce((sum, number, index) => {
      return usedIndexes.has(index) ? sum : sum + number;
    }, 0);

    return bestMiddle + this.divideExtraForAverage(sideSum);
  }

  calculateSetAverageScore(number, length) {
    if (!number) return 0;
    if (length <= 3) return number;
    return number + this.divideExtraForAverage(number * (length - 3));
  }

  divideExtraForAverage(value) {
    if (value <= 0) return 0;
    if (value <= 3) return 1;

    const nearestLowerMultipleOfThree = Math.floor(value / 3) * 3;
    return Math.max(1, nearestLowerMultipleOfThree / 3);
  }
}

module.exports = { RackAnalyzer };
