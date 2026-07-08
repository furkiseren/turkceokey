// PATCH_ID: RESTART_PERSIST_ACTIVE_GAMES
// server/game/Deck.js

const { Tile, COLORS } = require('./Tile');

class Deck {
  constructor() {
    this.tiles = [];
    this.drawPile = [];
    this.discardPile = [];
    this.okeyTile = null;
    this.indicator = null;
  }

  initialize() {
    this.tiles = this._createTiles();
    this._shuffle(this.tiles);
    this.drawPile = [...this.tiles];
    this.discardPile = [];
    this._determineOkey();
    return this;
  }

  _createTiles() {
    const tiles = [];

    for (const color of COLORS) {
      for (let number = 1; number <= 13; number++) {
        for (let copy = 0; copy < 2; copy++) {
          tiles.push(new Tile({
            id: `${color}-${number}-${copy}`,
            color,
            number,
          }));
        }
      }
    }

    tiles.push(new Tile({ id: 'fake-joker-0', isFakeJoker: true }));
    tiles.push(new Tile({ id: 'fake-joker-1', isFakeJoker: true }));

    return tiles;
  }

  _shuffle(array) {
    for (let i = array.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [array[i], array[j]] = [array[j], array[i]];
    }
  }

  _determineOkey() {
    this.indicator = this.drawPile.pop();

    const okeyNumber = this.indicator.isFakeJoker
      ? 1
      : (this.indicator.number % 13) + 1;

    const okeyColor = this.indicator.isFakeJoker
      ? 'red'
      : this.indicator.color;

    this.okeyTile = { color: okeyColor, number: okeyNumber };

    this.drawPile.forEach(tile => {
      if (tile.color === okeyColor && tile.number === okeyNumber) {
        tile.markAsOkey();
      }
    });
  }

  draw() {
    return this.drawPile.pop() ?? null;
  }

  drawFromDiscard() {
    return this.discardPile.pop() ?? null;
  }

  discard(tile) {
    if (!tile) return;
    this.discardPile.push(tile);
  }

  peekDiscard() {
    return this.discardPile.at(-1) ?? null;
  }

  recycleDiscardPileExceptTop() {
    if (this.discardPile.length <= 1) {
      return 0;
    }

    const topDiscard = this.discardPile.at(-1);
    const recyclable = this.discardPile.slice(0, -1);

    this._shuffle(recyclable);
    this.drawPile.push(...recyclable);
    this.discardPile = topDiscard ? [topDiscard] : [];

    return recyclable.length;
  }

  serialize() {
    return {
      tiles: this.tiles.map(tile => Deck.safeTileJSON(tile)),
      drawPile: this.drawPile.map(tile => Deck.safeTileJSON(tile)),
      discardPile: this.discardPile.map(tile => Deck.safeTileJSON(tile)),
      okeyTile: this.okeyTile,
      indicator: Deck.safeTileJSON(this.indicator),
    };
  }

  static fromJSON(data = {}) {
    const deck = new Deck();

    deck.tiles = Array.isArray(data.tiles) ? data.tiles.map(tile => Deck.hydrateTile(tile)) : [];
    deck.drawPile = Array.isArray(data.drawPile) ? data.drawPile.map(tile => Deck.hydrateTile(tile)) : [];
    deck.discardPile = Array.isArray(data.discardPile) ? data.discardPile.map(tile => Deck.hydrateTile(tile)) : [];
    deck.okeyTile = data.okeyTile || null;
    deck.indicator = data.indicator ? Deck.hydrateTile(data.indicator) : null;

    return deck;
  }

  static hydrateTile(tile) {
    if (!tile) return null;

    const hydrated = new Tile({
      id: tile.id,
      color: tile.color ?? undefined,
      number: tile.number ?? undefined,
      isFakeJoker: Boolean(tile.isFakeJoker),
    });

    if (tile.isOkey) {
      hydrated.markAsOkey();
    }

    return hydrated;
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

  get remainingCount() {
    return this.drawPile.length;
  }
}

module.exports = { Deck };
