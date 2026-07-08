// PATCH_ID: RESTART_PERSIST_ACTIVE_GAMES
// server/game/Player.js

/**
 * Player — bir oyuncuyu ve elindeki taşları yönetir.
 */
class Player {
  constructor({ id, name, username = '', isAI = false, isAFKAI = false }) {
    if (!id) throw new Error('Player id zorunlu');
    if (!name) throw new Error('Player name zorunlu');

    this.id = id;
    this.name = name;
    this.username = username;
    this.isAI = isAI;
    this.isAFKAI = isAFKAI;

    this.hand = [];
    this.hasDrawn = false;

    // ileride AI için
    this.memory = null;
  }

  /** Ele taş ekle */
  addTile(tile) {
    if (!tile) throw new Error('Tile required');
    this.hand.push(tile);
  }

  /**
   * Elden taş at
   */
  removeTile(tileId) {
    if (!this.hasTile(tileId)) {
      throw new Error(`Taş elde yok: ${tileId}`);
    }

    const index = this.hand.findIndex(t => t.id === tileId);
    return this.hand.splice(index, 1)[0];
  }

  /** Taş elde var mı */
  hasTile(tileId) {
    return this.hand.some(t => t.id === tileId);
  }

  /** Tur başı reset */
  resetTurn() {
    this.hasDrawn = false;
  }

  /** Taş çekme kontrolü (game engine için önemli) */
  canDraw() {
    return !this.hasDrawn;
  }

  /** Taş çektiğini işaretle */
  markDrawn() {
    this.hasDrawn = true;
  }

  /** El büyüklüğü */
  get handSize() {
    return this.hand.length;
  }

  /** Debug / AI için snapshot */
  getSnapshot() {
    return {
      id: this.id,
      name: this.name,
      username: this.username,
      isAI: this.isAI,
      isAFKAI: this.isAFKAI,
      handSize: this.handSize,
    };
  }

  /** Persist için güvenli veri */
  serialize() {
    return {
      id: this.id,
      name: this.name,
      isAI: this.isAI,
      hasDrawn: this.hasDrawn,
      memory: this.memory,
      hand: this.hand.map(tile => Player.safeTileJSON(tile)),
    };
  }

  static fromJSON(data = {}) {
    const player = new Player({
      id: data.id,
      name: data.name || 'Oyuncu',
      username: data.username || '',
      isAI: Boolean(data.isAI),
      isAFKAI: Boolean(data.isAFKAI),
    });

    player.hasDrawn = Boolean(data.hasDrawn);
    player.memory = data.memory ?? null;
    player.hand = Array.isArray(data.hand) ? data.hand.map(tile => ({ ...tile })) : [];

    return player;
  }

  static safeTileJSON(tile) {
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

  /** Client'a güvenli veri */
  toJSON(hideHand = false) {
    return {
      id: this.id,
      name: this.name,
      username: this.username,
      isAI: this.isAI,
      isAFKAI: this.isAFKAI,
      handSize: this.handSize,
      hand: hideHand ? null : this.hand.map(t => Player.safeTileJSON(t)),
    };
  }
}

module.exports = { Player };
