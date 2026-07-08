// PATCH_ID: RULES_ADMIN_LOBBY_101_FIX
// PATCH_ID: CHAT_DRAWER_HALF_ISLAND
// PATCH_ID: CHAT_AND_SETTINGS_BUTTON_RIGHT
// PATCH_ID: RESTART_PERSIST_ACTIVE_GAMES
// server/game/Game.js

const { Deck } = require('./Deck');
const { Player } = require('./Player');

const GAME_STATES = Object.freeze({
  WAITING: 'waiting',
  DEALING: 'dealing',
  PLAYING: 'playing',
  FINISHED: 'finished',
});

const GAME_MODES = Object.freeze({
  CLASSIC: 'classic',
  OKY101: '101',
});

const MODE_CONFIGS = Object.freeze({
  [GAME_MODES.CLASSIC]: {
    name: 'Normal Okey',
    tilesPerPlayer: 14,
    openingExtraTile: true,
  },

  [GAME_MODES.OKY101]: {
    name: '101 Okey',
    tilesPerPlayer: 21,
    openingExtraTile: true,
  },
});

class Game {
  constructor({ gameId, mode = GAME_MODES.CLASSIC }) {
    if (!gameId) throw new Error('gameId zorunlu');

    if (!MODE_CONFIGS[mode]) {
      throw new Error(`Geçersiz oyun modu: ${mode}`);
    }

    this.gameId = gameId;
    this.mode = mode;
    this.modeConfig = MODE_CONFIGS[mode];

    this.state = GAME_STATES.WAITING;

    this.players = [];
    this.deck = new Deck();

    this.currentTurnIdx = 0;
    this.openingPlayerIdx = null;

    this.winner = null;
    this.winnerName = null;

    this.roundNumber = 1;

    this.hasFirstDiscardHappened = false;
    this.moveLog = [];

    this.discardHistoryByPlayer = new Map();

    this.rematchReadyPlayerIds = new Set();

    this.openedMeldsByPlayer = new Map();
    this.openedPlayers = new Set();
    this.pairOpenedPlayers = new Set();
    this.mustOpenDrawDiscardByPlayer = new Map();

    this.finishReason = null;
    this.lastFinishDiscard = null;
    this.lastFinishRack = null;
    this.drawPileRecycleCount = 0;

    this.chatMessages = [];
    this.turnDurationMs = 0;
    this.turnStartedAt = null;
    this.joinRequests = [];
  }

  // ─────────────────────────────────────────────
  // Players
  // ─────────────────────────────────────────────

  addPlayer(playerData) {
    if (this.state !== GAME_STATES.WAITING) {
      throw new Error('Oyun başladıktan sonra oyuncu eklenemez');
    }

    if (this.players.length >= 4) {
      throw new Error('Masa dolu (max 4 oyuncu)');
    }

    if (this.players.some(player => player.id === playerData.id)) {
      throw new Error('Bu oyuncu zaten masada');
    }

    const player = new Player(playerData);
    this.players.push(player);

    this.discardHistoryByPlayer.set(player.id, []);

    return player;
  }

  removePlayer(playerId) {
    const index = this.players.findIndex(player => player.id === playerId);

    if (index === -1) {
      return null;
    }

    const [removedPlayer] = this.players.splice(index, 1);
    this.discardHistoryByPlayer.delete(playerId);
    this.openedMeldsByPlayer.delete(playerId);
    this.openedPlayers.delete(playerId);
    this.pairOpenedPlayers.delete(playerId);
    this.rematchReadyPlayerIds.delete(playerId);

    if (this.players.length === 0) {
      this.currentTurnIdx = 0;
      this.openingPlayerIdx = null;
      return removedPlayer;
    }

    if (this.currentTurnIdx >= this.players.length) {
      this.currentTurnIdx = 0;
    }

    if (this.openingPlayerIdx !== null && this.openingPlayerIdx >= this.players.length) {
      this.openingPlayerIdx = 0;
    }

    return removedPlayer;
  }

  getPlayer(playerId) {
    return this.players.find(player => player.id === playerId) ?? null;
  }

  // ─────────────────────────────────────────────
  // Start / Round
  // ─────────────────────────────────────────────

  start() {
    if (this.players.length < 2) {
      throw new Error('En az 2 oyuncu gerekli');
    }

    if (this.players.length > 4) {
      throw new Error('En fazla 4 oyuncu olabilir');
    }

    this.state = GAME_STATES.DEALING;

    this.deck = new Deck();
    this.deck.initialize();

    this.winner = null;
    this.winnerName = null;
    this.finishReason = null;
    this.lastFinishDiscard = null;
    this.lastFinishRack = null;
    this.drawPileRecycleCount = 0;
    this.hasFirstDiscardHappened = false;
    this.moveLog = [];

    this.rematchReadyPlayerIds = new Set();

    this.openedMeldsByPlayer = new Map();
    this.openedPlayers = new Set();
    this.pairOpenedPlayers = new Set();

    this.discardHistoryByPlayer = new Map();

    for (const player of this.players) {
      player.hand = [];
      player.resetTurn();
      this.discardHistoryByPlayer.set(player.id, []);
    }

    this._dealTiles();

    this.state = GAME_STATES.PLAYING;
  }

  startNewRound() {
    if (this.players.length < 2) {
      throw new Error('Yeni el için en az 2 oyuncu gerekli');
    }

    this.roundNumber += 1;
    this.start();
  }

  _dealTiles() {
    this.openingPlayerIdx = Math.floor(Math.random() * this.players.length);

    this.players.forEach((player, idx) => {
      const count =
        this.modeConfig.tilesPerPlayer +
        (idx === this.openingPlayerIdx && this.modeConfig.openingExtraTile ? 1 : 0);

      for (let i = 0; i < count; i++) {
        const tile = this.deck.draw();

        if (!tile) {
          throw new Error('Deste bitti (dağıtım hatası)');
        }

        player.addTile(tile);
      }
    });

    this.currentTurnIdx = this.openingPlayerIdx;
    this.turnStartedAt = Date.now();
  }

  // ─────────────────────────────────────────────
  // Draw
  // ─────────────────────────────────────────────

  drawFromPile(playerId) {
    const player = this._getActivePlayer(playerId);

    if (this._canFirstPlayerDiscardWithoutDraw(player)) {
      throw new Error('İlk oyuncu taş çekmeden taş atmalı');
    }

    if (player.hasDrawn) {
      throw new Error('Bu turda zaten taş çektin');
    }

    let tile = this.deck.draw();

    if (!tile) {
      const emptyResult = this._handleEmptyDrawPile();

      if (emptyResult.finished) {
        return null;
      }

      tile = this.deck.draw();
    }

    if (!tile) {
      this._finishGame(null, 'draw-pile-empty');
      return null;
    }

    player.addTile(tile);
    this._markPlayerDrawn(player);

    this._logMove({
      type: 'draw-pile',
      playerId,
      tileId: tile.id,
    });

    return tile;
  }

  drawFromDiscard(playerId, rackAnalyzer = null, slots = null) {
    const player = this._getActivePlayer(playerId);

    const staleMustOpenTileId = this.mustOpenDrawDiscardByPlayer.get(playerId);
    if (staleMustOpenTileId && !player.hasTile(staleMustOpenTileId)) {
      this.mustOpenDrawDiscardByPlayer.delete(playerId);
    }

    if (this._canFirstPlayerDiscardWithoutDraw(player)) {
      throw new Error('İlk oyuncu taş çekmeden taş atmalı');
    }

    if (player.hasDrawn) {
      throw new Error('Bu turda zaten taş çektin');
    }

    let mustOpenAfterDraw = false;
    let allowClosedDrawFromDiscard = false;

    if (
      this.mode === GAME_MODES.OKY101 &&
      !this.openedPlayers.has(playerId) &&
      !this.pairOpenedPlayers.has(playerId)
    ) {
      const topDiscard = this.deck.peekDiscard();

      if (topDiscard && rackAnalyzer) {
        allowClosedDrawFromDiscard = this._discardCompletesMeld(player, topDiscard, rackAnalyzer);
        mustOpenAfterDraw = allowClosedDrawFromDiscard;
      }
    }

    if (!allowClosedDrawFromDiscard &&
      this.mode === GAME_MODES.OKY101 &&
      !this.openedPlayers.has(playerId) &&
      !this.pairOpenedPlayers.has(playerId)
    ) {
      throw new Error('101’de açmadan atılandan taş alamazsın');
    }

    const tile = this.deck.drawFromDiscard();

    if (!tile) {
      throw new Error('Atılan taş yok');
    }

    player.addTile(tile);
    this._markPlayerDrawn(player);

    if (mustOpenAfterDraw) {
      this.mustOpenDrawDiscardByPlayer.set(playerId, tile.id);
    }

    this._markLastDiscardTaken(tile.id);

    this._logMove({
      type: 'draw-discard',
      playerId,
      tileId: tile.id,
    });

    return tile;
  }

  // ─────────────────────────────────────────────
  // Discard
  // ─────────────────────────────────────────────

  discardTile(playerId, tileId) {
    const player = this._getActivePlayer(playerId);

    if (!this._canFirstPlayerDiscardWithoutDraw(player) && !player.hasDrawn) {
      throw new Error('Önce taş çekmelisin');
    }

    const staleMustOpenTileId = this.mustOpenDrawDiscardByPlayer.get(playerId);
    if (staleMustOpenTileId && !player.hasTile(staleMustOpenTileId)) {
      this.mustOpenDrawDiscardByPlayer.delete(playerId);
    }

    const tile = player.removeTile(tileId);

    const mustOpenTileId = this.mustOpenDrawDiscardByPlayer.get(playerId);
    if (
      mustOpenTileId &&
      !this.openedPlayers.has(playerId) &&
      !this.pairOpenedPlayers.has(playerId) &&
      tileId !== mustOpenTileId
    ) {
      player.addTile(tile);
      throw new Error('AÃ§madan aldÄ±ÄŸÄ±n taÅŸÄ± kullanmadÄ±ysan aynÄ± taÅŸÄ± geri atmalÄ±sÄ±n');
    }

    this.mustOpenDrawDiscardByPlayer.delete(playerId);

    this.deck.discard(tile);
    this._addPlayerDiscard(player.id, tile);

    this.hasFirstDiscardHappened = true;

    this._logMove({
      type: 'discard',
      playerId,
      tileId: tile.id,
    });

    if (player.handSize === 0) {
      this._finishGame(player.id);
      return tile;
    }

    this._nextTurn();

    return tile;
  }

  // ─────────────────────────────────────────────
  // Normal Okey Finish
  // ─────────────────────────────────────────────

  _discardCompletesMeld(player, discardTile, rackAnalyzer) {
    const hand = player.hand || [];
    const maxPartners = Math.min(3, hand.length);
    const combinations = [];

    const collect = (start, chosen, targetSize) => {
      if (chosen.length === targetSize) {
        combinations.push(chosen);
        return;
      }

      for (let index = start; index < hand.length; index++) {
        collect(index + 1, [...chosen, hand[index]], targetSize);
      }
    };

    for (let size = 1; size <= maxPartners; size++) {
      collect(0, [], size);
    }

    return combinations.some(partners => {
      const candidateTiles = [...partners, discardTile];
      const group = rackAnalyzer.analyzeGroup(
        candidateTiles.map((tile, slotIndex) => ({ tile, slotIndex })),
        this.mode,
        this.deck.okeyTile,
      );

      return group.isValid && (group.kind === 'run' || group.kind === 'set' || group.kind === 'pair');
    });
  }

  finishClassicWithRack(playerId, slots, rackAnalyzer) {
    const player = this._getActivePlayer(playerId);

    if (this.mode !== GAME_MODES.CLASSIC) {
      throw new Error('Bitmeyi dene şu an sadece Normal Okey modunda aktif');
    }

    const finishResult = rackAnalyzer.canFinishClassic({
      slots,
      hand: player.hand,
      okeyTile: this.deck.okeyTile,
    });

    if (!finishResult.canFinish) {
      throw new Error(finishResult.reason);
    }

    this.lastFinishRack = this._createRackSnapshotFromSlots(
      player,
      slots,
      finishResult.discardTileId
    );

    if (finishResult.discardTileId) {
      const discardedTile = player.removeTile(finishResult.discardTileId);
      this.deck.discard(discardedTile);
      this._addPlayerDiscard(player.id, discardedTile);

      this.lastFinishDiscard = this._safeTileJSON(discardedTile);

      this._logMove({
        type: 'finish-discard',
        playerId,
        tileId: discardedTile.id,
      });
    }

    this._finishGame(player.id, 'classic-finish');

    return {
      winner: player,
      finishType: finishResult.finishType,
      discardTileId: finishResult.discardTileId,
      analysis: finishResult.analysis,
    };
  }


  finishClassicWithDiscard(playerId, tileId, slots, rackAnalyzer) {
    const player = this._getActivePlayer(playerId);

    if (this.mode !== GAME_MODES.CLASSIC) {
      throw new Error('Son taşı atıp bitme sadece Normal Okey modunda aktif');
    }

    if (!this._canFirstPlayerDiscardWithoutDraw(player) && !player.hasDrawn) {
      throw new Error('Önce taş çekmelisin');
    }

    if (!tileId) {
      throw new Error('Atılacak son taş seçilmedi');
    }

    if (!player.hasTile(tileId)) {
      throw new Error('Atılacak taş elde bulunamadı');
    }

    const remainingHand = player.hand.filter(tile => tile.id !== tileId);
    const remainingSlots = this._removeTileIdFromSlots(slots, tileId);

    const finishResult = rackAnalyzer.canFinishClassic({
      slots: remainingSlots,
      hand: remainingHand,
      allowNoDiscard: true,
    });

    if (!finishResult.canFinish) {
      throw new Error(finishResult.reason);
    }

    this.lastFinishRack = this._createRackSnapshotFromSlots(
      player,
      remainingSlots,
      tileId
    );

    const discardedTile = player.removeTile(tileId);
    this.deck.discard(discardedTile);
    this._addPlayerDiscard(player.id, discardedTile);
    this.lastFinishDiscard = this._safeTileJSON(discardedTile);
    this.hasFirstDiscardHappened = true;

    this._logMove({
      type: 'finish-final-discard',
      playerId,
      tileId: discardedTile.id,
    });

    this._finishGame(player.id, 'classic-final-discard');

    return {
      winner: player,
      finishType: finishResult.finishType,
      discardTileId: discardedTile.id,
      discardedTile,
      analysis: finishResult.analysis,
    };
  }

  // ─────────────────────────────────────────────
  // 101 Open
  // ─────────────────────────────────────────────

  open101WithRack(playerId, slots, rackAnalyzer) {
    const player = this._getActivePlayer(playerId);

    if (this.mode !== GAME_MODES.OKY101) {
      throw new Error('101 açma sadece 101 Okey modunda kullanılabilir');
    }

    if (this.pairOpenedPlayers.has(playerId) && !this.openedPlayers.has(playerId)) {
      throw new Error('Zaten 101 açtın');
    }

    const analysis = rackAnalyzer.analyze({
      slots,
      hand: player.hand,
      mode: this.mode,
      okeyTile: this.deck.okeyTile,
    });

    const validGroups = analysis.groups.filter(group => {
      return group.isValid && (group.kind === 'run' || group.kind === 'set');
    });

    if (validGroups.length === 0) {
      throw new Error('Açılacak geçerli per yok');
    }

    const totalScore = validGroups.reduce((sum, group) => {
      return sum + (group.score || 0);
    }, 0);

    const averageScore = analysis.averageScore || 0;

    const alreadyOpened101 = this.openedPlayers.has(playerId);

    if (!alreadyOpened101 && totalScore < 101 && averageScore < 34) {
      throw new Error(`101 açmak için en az 101 puan veya 34 ortalama gerekli. Puan: ${totalScore}, Ortalama: ${averageScore}`);
    }

    const tileIdsToRemove = [];

    for (const group of validGroups) {
      for (const entry of group.tiles) {
        const tileId = entry.tile?.id;

        if (tileId && !entry.tile?.isTableIndicator) {
          tileIdsToRemove.push(tileId);
        }
      }
    }

    const uniqueTileIds = [...new Set(tileIdsToRemove)];

    for (const tileId of uniqueTileIds) {
      if (!player.hasTile(tileId)) {
        throw new Error(`Açılacak taş elde bulunamadı: ${tileId}`);
      }
    }

    const openedMelds = validGroups.map(group => ({
      kind: group.kind,
      score: group.score || 0,
      tiles: group.tiles.map(entry => this._safeTileJSON(entry.tile)),
    }));

    for (const tileId of uniqueTileIds) {
      player.removeTile(tileId);
    }

    this.openedPlayers.add(playerId);
    this.mustOpenDrawDiscardByPlayer.delete(playerId);

    const previousMelds = this.openedMeldsByPlayer.get(playerId) || [];
    this.openedMeldsByPlayer.set(playerId, [...previousMelds, ...openedMelds]);

    this._logMove({
      type: 'open-101',
      playerId,
      score: totalScore,
    });

    return {
      type: '101',
      score: totalScore,
      averageScore,
      melds: openedMelds,
      analysis,
    };
  }

  openPairsWithRack(playerId, slots, rackAnalyzer) {
    const player = this._getActivePlayer(playerId);

    if (this.mode !== GAME_MODES.OKY101) {
      throw new Error('Çift açma sadece 101 Okey modunda kullanılabilir');
    }

    if (false && this.pairOpenedPlayers.has(playerId)) {
      throw new Error('Zaten çift açtın');
    }

    const analysis = rackAnalyzer.analyze({
      slots,
      hand: player.hand,
      mode: this.mode,
      okeyTile: this.deck.okeyTile,
    });

    const validPairs = analysis.groups.filter(group => {
      return group.isValid && group.kind === 'pair';
    });

    const requiredPairCount = (this.openedPlayers.has(playerId) || this.pairOpenedPlayers.has(playerId)) ? 1 : 5;
    const openedPairs = [...validPairs];
    const usedPairTileIds = new Set(validPairs.flatMap(group => {
      return (group.tiles || []).map(entry => entry.tile?.id).filter(Boolean);
    }));

    if (requiredPairCount === 5 && validPairs.length === 4 && this.deck.indicator) {
      const indicatorTile = this.deck.indicator;
      const matchingTile = player.hand.find(tile => {
        return !usedPairTileIds.has(tile.id) &&
          !tile.isOkey &&
          !tile.isFakeJoker &&
          tile.color === indicatorTile.color &&
          tile.number === indicatorTile.number;
      });

      if (matchingTile) {
        openedPairs.push({
          kind: 'pair',
          isValid: true,
          score: Number(indicatorTile.number || 0) * 2,
          tiles: [
            { tile: matchingTile },
            {
              tile: {
                ...this._safeTileJSON(indicatorTile),
                id: `table-indicator-${indicatorTile.id}`,
                isTableIndicator: true,
              },
            },
          ],
        });
      }
    }

    if (openedPairs.length < requiredPairCount) {
      throw new Error(`Çift açmak için en az 5 çift gerekli. Şu an: ${validPairs.length}`);
    }

    const tileIdsToRemove = [];

    for (const group of openedPairs) {
      for (const entry of group.tiles) {
        const tileId = entry.tile?.id;

        if (tileId && !entry.tile?.isTableIndicator) {
          tileIdsToRemove.push(tileId);
        }
      }
    }

    const uniqueTileIds = [...new Set(tileIdsToRemove)];

    for (const tileId of uniqueTileIds) {
      if (!player.hasTile(tileId)) {
        throw new Error(`Açılacak taş elde bulunamadı: ${tileId}`);
      }
    }

    const openedMelds = openedPairs.map(group => ({
      kind: 'pair',
      score: group.score || 0,
      tiles: group.tiles.map(entry => ({
        ...this._safeTileJSON(entry.tile),
        isTableIndicator: Boolean(entry.tile?.isTableIndicator),
      })),
    }));

    for (const tileId of uniqueTileIds) {
      player.removeTile(tileId);
    }

    this.pairOpenedPlayers.add(playerId);
    this.mustOpenDrawDiscardByPlayer.delete(playerId);

    const previousMelds = this.openedMeldsByPlayer.get(playerId) || [];
    this.openedMeldsByPlayer.set(playerId, [...previousMelds, ...openedMelds]);

    this._logMove({
      type: 'open-pairs',
      playerId,
      pairCount: openedPairs.length,
    });

    return {
      type: 'pair',
      pairCount: openedPairs.length,
      melds: openedMelds,
      analysis,
    };
  }

  // ─────────────────────────────────────────────
  // AI
  // ─────────────────────────────────────────────

  finish101FromHand(playerId, slots, rackAnalyzer) {
    const player = this._getActivePlayer(playerId);

    if (this.mode !== GAME_MODES.OKY101) {
      throw new Error('Elden bit sadece 101 Okey modunda kullanÄ±labilir');
    }

    const analysis = rackAnalyzer.analyze({
      slots,
      hand: player.hand,
      mode: this.mode,
      okeyTile: this.deck.okeyTile,
    });
    const validGroups = analysis.groups.filter(group => {
      return group.isValid && (group.kind === 'run' || group.kind === 'set' || group.kind === 'pair');
    });
    const usedTileCount = validGroups.reduce((sum, group) => sum + (group.tiles?.length || 0), 0);
    const hasBadGroup = analysis.groups.some(group => {
      return !group.isValid || group.kind === 'single' || group.kind === 'invalid';
    });

    if (hasBadGroup || usedTileCount !== player.handSize || validGroups.length === 0) {
      throw new Error('Elden bitmek iÃ§in eldeki tÃ¼m taÅŸlar geÃ§erli per veya Ã§ift olmalÄ±');
    }

    this.lastFinishRack = this._createRackSnapshotFromSlots(player, slots);
    player.hand = [];
    this._finishGame(player.id, '101-hand-finish');

    return {
      analysis,
      finishType: '101-hand',
    };
  }

  addTileToOpenedMeld(playerId, { targetPlayerId, meldIndex, tileId }, rackAnalyzer) {
    const player = this._getActivePlayer(playerId);

    if (this.mode !== GAME_MODES.OKY101) {
      throw new Error('Taş işleme sadece 101 Okey modunda kullanılabilir');
    }

    if (!this.openedPlayers.has(playerId) && !this.pairOpenedPlayers.has(playerId)) {
      throw new Error('Önce 101 veya çift açmalısın');
    }

    if (!tileId || !player.hasTile(tileId)) {
      throw new Error('İşlenecek taş elde bulunamadı');
    }

    const melds = this.openedMeldsByPlayer.get(targetPlayerId) || [];
    const targetMeld = melds[Number(meldIndex)];

    if (!targetMeld) {
      throw new Error('Hedef per bulunamadı');
    }

    if (targetMeld.kind === 'pair') {
      throw new Error('Çift perine taş işlenemez');
    }

    const tile = player.hand.find(item => item.id === tileId);
    const existingTiles = targetMeld.tiles || [];
    const addedTile = this._safeTileJSON(tile);
    const candidateOrders = [
      [...existingTiles, addedTile],
      [addedTile, ...existingTiles],
    ];

    if (targetMeld.kind === 'run') {
      const sortedRun = [...existingTiles, addedTile].sort((a, b) => {
        const aWildcard = a?.isOkey || a?.isFakeJoker;
        const bWildcard = b?.isOkey || b?.isFakeJoker;
        if (aWildcard !== bWildcard) return aWildcard ? 1 : -1;
        return (a?.number || 0) - (b?.number || 0);
      });
      candidateOrders.push(sortedRun);
    }

    const candidateIdSet = new Set([...existingTiles, addedTile].map(item => item.id));
    let validGroup = null;
    let returnedWildcard = null;

    const wildcardTile = existingTiles.find(item => item?.isOkey || item?.isFakeJoker);
    if (wildcardTile) {
      const withoutWildcard = existingTiles.filter(item => item.id !== wildcardTile.id);
      const replacementOrders = [
        [...withoutWildcard, addedTile],
        [addedTile, ...withoutWildcard],
      ];

      if (targetMeld.kind === 'run') {
        replacementOrders.push([...withoutWildcard, addedTile].sort((a, b) => (a?.number || 0) - (b?.number || 0)));
      }

      for (const candidateTiles of replacementOrders) {
        const candidateSlots = candidateTiles.map(item => item.id);
        const analysis = rackAnalyzer.analyze({
          slots: candidateSlots,
          hand: candidateTiles,
          mode: this.mode,
          okeyTile: this.deck.okeyTile,
        });

        validGroup = analysis.groups.find(group => group.isValid && group.kind === targetMeld.kind);
        if (validGroup) {
          returnedWildcard = wildcardTile;
          break;
        }
      }
    }

    for (const candidateTiles of returnedWildcard ? [] : candidateOrders) {
      const candidateSlots = candidateTiles.map(item => item.id);
      const analysis = rackAnalyzer.analyze({
        slots: candidateSlots,
        hand: candidateTiles,
        mode: this.mode,
        okeyTile: this.deck.okeyTile,
      });

      validGroup = analysis.groups.find(group => {
        if (!group.isValid || group.kind !== targetMeld.kind) return false;
        const groupIds = group.tiles.map(entry => entry.tile?.id).filter(Boolean);
        return groupIds.length === candidateIdSet.size && groupIds.every(id => candidateIdSet.has(id));
      });

      if (validGroup) break;
    }

    if (!validGroup) {
      throw new Error('Bu taş hedef peri geçerli yapmıyor');
    }

    const removed = player.removeTile(tileId);
    if (returnedWildcard) {
      player.addTile({ ...returnedWildcard });
    }
    const updatedMeld = {
      ...targetMeld,
      score: validGroup.score || targetMeld.score || 0,
      tiles: validGroup.tiles.map(entry => this._safeTileJSON(entry.tile)),
    };

    melds[Number(meldIndex)] = updatedMeld;
    this.openedMeldsByPlayer.set(targetPlayerId, melds);

    this._logMove({
      type: 'add-to-opened-meld',
      playerId,
      targetPlayerId,
      meldIndex: Number(meldIndex),
      tileId: removed.id,
    });

    if (player.handSize === 0) {
      this._finishGame(player.id, '101-table-finish');
    }

    return {
      tile: this._safeTileJSON(removed),
      meld: updatedMeld,
      analysis: validGroup,
    };
  }

  playAITurnIfNeeded() {
    if (this.state !== GAME_STATES.PLAYING) {
      return null;
    }

    const player = this.currentPlayer;

    if (!player?.isAI) {
      return null;
    }

    let drawnTile = null;

    if (!this._canFirstPlayerDiscardWithoutDraw(player)) {
      const topDiscard = this.deck.peekDiscard();

      if (!player.hasDrawn) {
        if (topDiscard && this._shouldAITakeDiscard(player, topDiscard)) {
          drawnTile = this.deck.drawFromDiscard();
          this._markLastDiscardTaken(drawnTile.id);
        } else {
          drawnTile = this.deck.draw();

          if (!drawnTile) {
            const emptyResult = this._handleEmptyDrawPile();

            if (emptyResult.finished) {
              return {
                type: 'ai-empty-draw-finish',
                playerId: player.id,
                playerName: player.name,
              };
            }

            drawnTile = this.deck.draw();
          }
        }

        if (!drawnTile) {
          this._finishGame(null, 'draw-pile-empty');
          return {
            type: 'ai-empty-draw-finish',
            playerId: player.id,
            playerName: player.name,
          };
        }

        player.addTile(drawnTile);
        this._markPlayerDrawn(player);
      }
    }

    const discardTile = this._chooseAIDiscardTile(player);

    if (!discardTile) {
      throw new Error('AI atacak taş bulamadı');
    }

    const discarded = player.removeTile(discardTile.id);

    this.deck.discard(discarded);
    this._addPlayerDiscard(player.id, discarded);

    this.hasFirstDiscardHappened = true;

    const move = {
      type: 'ai-turn',
      playerId: player.id,
      playerName: player.name,
      drawn: drawnTile ? this._safeTileJSON(drawnTile) : null,
      discarded: this._safeTileJSON(discarded),
    };

    this._logMove(move);

    if (player.handSize === 0) {
      this._finishGame(player.id);
      return move;
    }

    this._nextTurn();

    return move;
  }

  _shouldAITakeDiscard(player, tile) {
    if (!tile || tile.isOkey || tile.isFakeJoker) {
      return true;
    }

    const sameNumberCount = player.hand.filter(handTile => {
      return !handTile.isOkey && !handTile.isFakeJoker && handTile.number === tile.number;
    }).length;

    if (sameNumberCount >= 2) {
      return true;
    }

    const closeNumberCount = player.hand.filter(handTile => {
      return (
        !handTile.isJoker &&
        !handTile.isOkey &&
        !handTile.isFakeJoker &&
        handTile.color === tile.color &&
        Math.abs(handTile.number - tile.number) <= 2
      );
    }).length;

    return closeNumberCount >= 2;
  }

  _chooseAIDiscardTile(player) {
    const mustOpenTileId = this.mustOpenDrawDiscardByPlayer.get(player.id);
    if (mustOpenTileId && !this.openedPlayers.has(player.id) && !this.pairOpenedPlayers.has(player.id)) {
      const mustTile = player.hand.find(tile => tile.id === mustOpenTileId);
      if (mustTile) return mustTile;
      this.mustOpenDrawDiscardByPlayer.delete(player.id);
    }

    const normalTiles = player.hand.filter(tile => !tile.isOkey && !tile.isFakeJoker);
    const candidateTiles = normalTiles.length > 0 ? normalTiles : player.hand;

    if (candidateTiles.length === 0) {
      return null;
    }

    const scored = candidateTiles.map(tile => ({
      tile,
      score: this._scoreTileForAI(player, tile),
    }));

    scored.sort((a, b) => a.score - b.score);

    return scored[0].tile;
  }

  _chooseTimeoutDiscardTile(player) {
    const mustOpenTileId = this.mustOpenDrawDiscardByPlayer.get(player.id);
    if (mustOpenTileId && !this.openedPlayers.has(player.id) && !this.pairOpenedPlayers.has(player.id)) {
      const mustTile = player.hand.find(tile => tile.id === mustOpenTileId);
      if (mustTile) return mustTile;
      this.mustOpenDrawDiscardByPlayer.delete(player.id);
    }

    const normalTiles = player.hand.filter(tile => !tile.isJoker && !tile.isOkey && !tile.isFakeJoker);
    const candidateTiles = normalTiles.length > 0 ? normalTiles : player.hand;

    if (candidateTiles.length === 0) {
      return null;
    }

    const scored = candidateTiles.map(tile => ({
      tile,
      score: this._scoreTileForAI(player, tile),
    }));

    scored.sort((a, b) => a.score - b.score);

    const weakTiles = scored.slice(0, Math.max(1, Math.ceil(scored.length / 3)));
    return weakTiles[Math.floor(Math.random() * weakTiles.length)].tile;
  }

  _scoreTileForAI(player, tile) {
    if (tile.isOkey || tile.isFakeJoker) {
      return 9999;
    }

    let score = this._scoreTileMeldValue(player, tile);

    const sameNumberDifferentColors = player.hand.filter(other => {
      return (
        other.id !== tile.id &&
        !other.isOkey &&
        !other.isFakeJoker &&
        other.number === tile.number &&
        other.color !== tile.color
      );
    }).length;

    score += sameNumberDifferentColors * 8;

    const sameColorCloseNumbers = player.hand.filter(other => {
      return (
        other.id !== tile.id &&
        !other.isOkey &&
        !other.isFakeJoker &&
        other.color === tile.color &&
        Math.abs(other.number - tile.number) <= 2
      );
    }).length;

    score += sameColorCloseNumbers * 6;

    score -= tile.number * 0.15;

    return score;
  }

  _scoreTileMeldValue(player, tile) {
    const hand = (player.hand || []).filter(other => other.id !== tile.id);
    let score = 0;

    const partners = hand.filter(other => !other.isOkey && !other.isFakeJoker);
    const sameNumberColors = new Set(partners
      .filter(other => other.number === tile.number && other.color !== tile.color)
      .map(other => other.color));
    if (sameNumberColors.size >= 2) score += 120;
    else if (sameNumberColors.size === 1) score += 24;

    const sameColorNumbers = new Set(partners
      .filter(other => other.color === tile.color)
      .map(other => other.number));

    const has = number => sameColorNumbers.has(number);
    if ((has(tile.number - 2) && has(tile.number - 1)) ||
        (has(tile.number - 1) && has(tile.number + 1)) ||
        (has(tile.number + 1) && has(tile.number + 2))) {
      score += 130;
    } else if (has(tile.number - 1) || has(tile.number + 1)) {
      score += 34;
    } else if (has(tile.number - 2) || has(tile.number + 2)) {
      score += 16;
    }

    return score;
  }

  // ─────────────────────────────────────────────
  // Turns
  // ─────────────────────────────────────────────

  _nextTurn() {
    if (this.players.length === 0) {
      this.currentTurnIdx = 0;
      return;
    }

    this.players[this.currentTurnIdx]?.resetTurn();

    this.currentTurnIdx = (this.currentTurnIdx + 1) % this.players.length;
    this.turnStartedAt = Date.now();
  }

  setTurnDuration(durationMs) {
    this.turnDurationMs = Math.max(0, Number(durationMs) || 0);
    this.turnStartedAt = this.state === GAME_STATES.PLAYING ? Date.now() : null;
  }

  forceTimeoutTurn() {
    if (this.state !== GAME_STATES.PLAYING) {
      return null;
    }

    const player = this.currentPlayer;

    if (!player) {
      return null;
    }

    let drawnTile = null;

    if (!this._canFirstPlayerDiscardWithoutDraw(player) && !player.hasDrawn) {
      drawnTile = this.deck.draw();

      if (!drawnTile) {
        const emptyResult = this._handleEmptyDrawPile();

        if (emptyResult.finished) {
          return { type: 'timeout-empty-draw-finish', playerId: player.id, playerName: player.name };
        }

        drawnTile = this.deck.draw();
      }

      if (!drawnTile) {
        this._finishGame(null, 'draw-pile-empty');
        return { type: 'timeout-empty-draw-finish', playerId: player.id, playerName: player.name };
      }

      player.addTile(drawnTile);
      this._markPlayerDrawn(player);
    }

    const discardTile = this._chooseTimeoutDiscardTile(player);

    if (!discardTile) {
      return null;
    }

    const discarded = player.removeTile(discardTile.id);
    this.deck.discard(discarded);
    this._addPlayerDiscard(player.id, discarded);
    this.hasFirstDiscardHappened = true;

    const move = {
      type: 'timeout-discard',
      playerId: player.id,
      playerName: player.name,
      drawn: drawnTile ? this._safeTileJSON(drawnTile) : null,
      discarded: this._safeTileJSON(discarded),
    };

    this._logMove(move);

    if (player.handSize === 0) {
      this._finishGame(player.id, 'timeout-finish');
      return move;
    }

    this._nextTurn();
    return move;
  }

  get currentPlayer() {
    return this.players[this.currentTurnIdx] ?? null;
  }

  _getActivePlayer(playerId) {
    if (this.state !== GAME_STATES.PLAYING) {
      throw new Error('Oyun aktif değil');
    }

    const player = this.currentPlayer;

    if (!player) {
      throw new Error('Aktif oyuncu yok');
    }

    if (player.id !== playerId) {
      throw new Error('Sıra sende değil');
    }

    return player;
  }

  _canFirstPlayerDiscardWithoutDraw(player) {
    return (
      !this.hasFirstDiscardHappened &&
      this.openingPlayerIdx !== null &&
      this.players[this.openingPlayerIdx]?.id === player.id
    );
  }

  _markPlayerDrawn(player) {
    if (typeof player.markDrawn === 'function') {
      player.markDrawn();
      return;
    }

    player.hasDrawn = true;
  }

  // ─────────────────────────────────────────────
  // Finish / Rematch
  // ─────────────────────────────────────────────

  _finishGame(playerId, reason = 'finish') {
    const player = playerId ? this.getPlayer(playerId) : null;

    this.winner = player?.id ?? null;
    this.winnerName = player?.name ?? 'Yok';
    this.finishReason = reason;
    this.state = GAME_STATES.FINISHED;

    this.rematchReadyPlayerIds = new Set();

    for (const aiPlayer of this.players.filter(p => p.isAI)) {
      this.rematchReadyPlayerIds.add(aiPlayer.id);
    }

    this._logMove({
      type: 'finish',
      playerId: player?.id ?? null,
      reason,
    });
  }

  requestRematch(playerId) {
    if (this.state !== GAME_STATES.FINISHED) {
      throw new Error('Oyun henüz bitmedi');
    }

    const player = this.getPlayer(playerId);

    if (!player) {
      throw new Error('Oyuncu bulunamadı');
    }

    this.rematchReadyPlayerIds.add(playerId);

    for (const aiPlayer of this.players.filter(p => p.isAI)) {
      this.rematchReadyPlayerIds.add(aiPlayer.id);
    }

    const humanPlayers = this.players.filter(player => !player.isAI);

    const humanReadyCount = humanPlayers.filter(player => {
      return this.rematchReadyPlayerIds.has(player.id);
    }).length;

    const allHumansReady =
      humanPlayers.length > 0 && humanReadyCount === humanPlayers.length;

    return {
      humanReadyCount,
      humanTotalCount: humanPlayers.length,
      allHumansReady,
    };
  }

  // ─────────────────────────────────────────────
  // Discard history / log
  // ─────────────────────────────────────────────

  _addPlayerDiscard(playerId, tile) {
    const history = this.discardHistoryByPlayer.get(playerId) || [];

    history.unshift({
      tile: this._safeTileJSON(tile),
      taken: false,
      at: Date.now(),
    });

    this.discardHistoryByPlayer.set(playerId, history);
  }

  _markLastDiscardTaken(tileId) {
    for (const [playerId, history] of this.discardHistoryByPlayer.entries()) {
      const entry = history.find(historyEntry => historyEntry.tile?.id === tileId);

      if (entry) {
        entry.taken = true;
        this.discardHistoryByPlayer.set(playerId, history);
        return;
      }
    }
  }

  _logMove(move) {
    this.moveLog.push({
      ...move,
      at: Date.now(),
    });
  }

  _createRackSnapshotFromSlots(player, slots, excludeTileId = null) {
    const normalizedSlots = Array.isArray(slots)
      ? slots.slice(0, 42)
      : Array(42).fill(null);

    while (normalizedSlots.length < 42) {
      normalizedSlots.push(null);
    }

    const tileMap = new Map();

    for (const tile of player.hand || []) {
      if (excludeTileId && tile.id === excludeTileId) continue;
      tileMap.set(tile.id, tile);
    }

    return {
      playerId: player.id,
      playerName: player.name,
      slots: normalizedSlots.map(tileId => {
        if (!tileId) return null;
        const tile = tileMap.get(tileId);
        return tile ? this._safeTileJSON(tile) : null;
      }),
    };
  }

  _safeTileJSON(tile) {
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


  _handleEmptyDrawPile() {
    if (this.mode === GAME_MODES.OKY101) {
      this._finishGame(null, 'draw-pile-empty-101');
      return { finished: true, recycled: false, recycledCount: 0 };
    }

    if (this.drawPileRecycleCount > 0) {
      this._finishGame(null, 'draw-pile-empty-after-recycle');
      return { finished: true, recycled: false, recycledCount: 0 };
    }

    const recycledCount = this.deck.recycleDiscardPileExceptTop();

    if (recycledCount <= 0) {
      this._finishGame(null, 'draw-pile-empty-no-recycle');
      return { finished: true, recycled: false, recycledCount: 0 };
    }

    this.drawPileRecycleCount += 1;

    this._logMove({
      type: 'recycle-discard-pile',
      recycledCount,
    });

    return { finished: false, recycled: true, recycledCount };
  }

  _removeTileIdFromSlots(slots, tileId) {
    if (!Array.isArray(slots)) {
      return [];
    }

    let removed = false;

    return slots.map(slotTileId => {
      if (!removed && slotTileId === tileId) {
        removed = true;
        return null;
      }

      return slotTileId;
    });
  }


  addChatMessage({ playerId, playerName, message, profileImage = '', isHost = false, isAI = false }) {
    const text = String(message || '').trim();

    if (!text) {
      throw new Error('Mesaj boş olamaz');
    }

    if (text.length > 240) {
      throw new Error('Mesaj en fazla 240 karakter olabilir');
    }

    const entry = {
      id: `chat-${Date.now()}-${Math.floor(Math.random() * 100000)}`,
      playerId,
      playerName: playerName || 'Oyuncu',
      profileImage,
      isHost: Boolean(isHost),
      isAI: Boolean(isAI),
      message: text,
      at: Date.now(),
    };

    this.chatMessages.push(entry);

    if (this.chatMessages.length > 80) {
      this.chatMessages = this.chatMessages.slice(-80);
    }

    return entry;
  }

  // ─────────────────────────────────────────────
  // Persist
  // ─────────────────────────────────────────────

  serialize() {
    return {
      gameId: this.gameId,
      mode: this.mode,
      state: this.state,
      players: this.players.map(player => player.serialize?.() ?? {
        id: player.id,
        name: player.name,
        isAI: player.isAI,
        hasDrawn: player.hasDrawn,
        hand: player.hand || [],
      }),
      deck: this.deck.serialize?.() ?? null,
      currentTurnIdx: this.currentTurnIdx,
      openingPlayerIdx: this.openingPlayerIdx,
      winner: this.winner,
      winnerName: this.winnerName,
      roundNumber: this.roundNumber,
      hasFirstDiscardHappened: this.hasFirstDiscardHappened,
      moveLog: this.moveLog,
      discardHistoryByPlayer: [...this.discardHistoryByPlayer.entries()],
      rematchReadyPlayerIds: [...this.rematchReadyPlayerIds],
      openedMeldsByPlayer: [...this.openedMeldsByPlayer.entries()],
      openedPlayers: [...this.openedPlayers],
      pairOpenedPlayers: [...this.pairOpenedPlayers],
      mustOpenDrawDiscardByPlayer: [...this.mustOpenDrawDiscardByPlayer.entries()],
      finishReason: this.finishReason,
      lastFinishDiscard: this.lastFinishDiscard,
      lastFinishRack: this.lastFinishRack,
      drawPileRecycleCount: this.drawPileRecycleCount,
      roomCode: this.roomCode || null,
      hostId: this.hostId || null,
      chatMessages: this.chatMessages || [],
      turnDurationMs: this.turnDurationMs || 0,
      turnStartedAt: this.turnStartedAt || null,
      joinRequests: this.joinRequests || [],
    };
  }

  static fromJSON(data = {}) {
    const game = new Game({
      gameId: data.gameId,
      mode: data.mode || GAME_MODES.CLASSIC,
    });

    game.state = data.state || GAME_STATES.WAITING;
    game.players = Array.isArray(data.players)
      ? data.players.map(player => Player.fromJSON(player))
      : [];

    game.deck = data.deck ? Deck.fromJSON(data.deck) : new Deck();

    game.currentTurnIdx = Number.isInteger(data.currentTurnIdx) ? data.currentTurnIdx : 0;
    game.openingPlayerIdx = data.openingPlayerIdx ?? null;
    game.winner = data.winner ?? null;
    game.winnerName = data.winnerName ?? null;
    game.roundNumber = data.roundNumber || 1;
    game.hasFirstDiscardHappened = Boolean(data.hasFirstDiscardHappened);
    game.moveLog = Array.isArray(data.moveLog) ? data.moveLog : [];

    game.discardHistoryByPlayer = new Map(Array.isArray(data.discardHistoryByPlayer) ? data.discardHistoryByPlayer : []);
    game.rematchReadyPlayerIds = new Set(Array.isArray(data.rematchReadyPlayerIds) ? data.rematchReadyPlayerIds : []);
    game.openedMeldsByPlayer = new Map(Array.isArray(data.openedMeldsByPlayer) ? data.openedMeldsByPlayer : []);
    game.openedPlayers = new Set(Array.isArray(data.openedPlayers) ? data.openedPlayers : []);
    game.pairOpenedPlayers = new Set(Array.isArray(data.pairOpenedPlayers) ? data.pairOpenedPlayers : []);
    game.mustOpenDrawDiscardByPlayer = new Map(Array.isArray(data.mustOpenDrawDiscardByPlayer) ? data.mustOpenDrawDiscardByPlayer : []);

    game.finishReason = data.finishReason ?? null;
    game.lastFinishDiscard = data.lastFinishDiscard ?? null;
    game.lastFinishRack = data.lastFinishRack ?? null;
    game.drawPileRecycleCount = data.drawPileRecycleCount || 0;

    game.roomCode = data.roomCode || null;
    game.hostId = data.hostId || null;
    game.chatMessages = Array.isArray(data.chatMessages) ? data.chatMessages.slice(-80) : [];
    game.turnDurationMs = Number(data.turnDurationMs || 0);
    game.turnStartedAt = data.turnStartedAt || null;
    game.joinRequests = Array.isArray(data.joinRequests) ? data.joinRequests : [];

    if (game.currentTurnIdx >= game.players.length) {
      game.currentTurnIdx = 0;
    }

    return game;
  }

  // ─────────────────────────────────────────────
  // State
  // ─────────────────────────────────────────────

  getStateFor(playerId) {
    const currentPlayer = this.currentPlayer;

    return {
      gameId: this.gameId,
      mode: this.mode,
      modeName: this.modeConfig.name,
      modeConfig: this.modeConfig,

      state: this.state,

      roundNumber: this.roundNumber,

      currentTurn: currentPlayer?.id ?? null,
      turnDurationMs: this.turnDurationMs || 0,
      turnStartedAt: this.turnStartedAt || null,
      turnDeadlineAt: this.turnDurationMs && this.turnStartedAt ? this.turnStartedAt + this.turnDurationMs : null,

      winner: this.winner,
      winnerName: this.winnerName,
      finishReason: this.finishReason,
      lastFinishDiscard: this.lastFinishDiscard,
      lastFinishRack: this.lastFinishRack,

      okeyTile: this.deck.okeyTile ?? null,
      indicator: this.deck.indicator?.toJSON?.() ?? null,
      discardTop: this.deck.peekDiscard()?.toJSON?.() ?? null,

      remainingTiles: this.deck.remainingCount,
      drawPileRecycleCount: this.drawPileRecycleCount,

      hasFirstDiscardHappened: this.hasFirstDiscardHappened,
      moveLogLength: this.moveLog.length,
      chatMessages: this.chatMessages || [],

      rematch: {
        readyPlayerIds: [...this.rematchReadyPlayerIds],
        humanReadyCount: this.players.filter(player => {
          return !player.isAI && this.rematchReadyPlayerIds.has(player.id);
        }).length,
        humanTotalCount: this.players.filter(player => !player.isAI).length,
      },

      openedMelds: this.players.map(player => ({
        playerId: player.id,
        playerName: player.name,
        isAI: player.isAI,
        hasOpened101: this.openedPlayers.has(player.id),
        hasOpenedPairs: this.pairOpenedPlayers.has(player.id),
        melds: this.openedMeldsByPlayer.get(player.id) || [],
      })),
      joinRequests: (this.joinRequests || []).filter(request => request.status === 'pending'),

      players: this.players.map(player => {
        const hideHand = player.id !== playerId;
        const base = player.toJSON(hideHand);

        const discardHistory = this.discardHistoryByPlayer.get(player.id) || [];
        const lastDiscardEntry = discardHistory.find(entry => !entry.taken) || null;

        return {
          ...base,
          lastDiscard: lastDiscardEntry?.tile ?? null,
          discardHistory,
          hasOpened101: this.openedPlayers.has(player.id),
          hasOpenedPairs: this.pairOpenedPlayers.has(player.id),
        };
      }),
    };
  }
}

module.exports = {
  Game,
  GAME_STATES,
  GAME_MODES,
  MODE_CONFIGS,
};
