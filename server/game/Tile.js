// server/game/Tile.js

/**
 * Renk sabitleri — 4 renk + joker kontrolü için
 */
const COLORS = Object.freeze(['red', 'blue', 'black', 'yellow']);

/**
 * Tile — tek bir Okey taşını temsil eder.
 */
class Tile {
  constructor({ id, color, number, isFakeJoker = false }) {
    this.id = id;
    this.isFakeJoker = isFakeJoker;

    // Fake joker ise validation yapma
    if (isFakeJoker) {
      this.color = null;
      this.number = null;
      this.isOkey = false;
      return;
    }

    if (!COLORS.includes(color)) {
      throw new Error(`Geçersiz renk: ${color}`);
    }

    if (!Number.isInteger(number) || number < 1 || number > 13) {
      throw new Error(`Geçersiz sayı: ${number}`);
    }

    this.color = color;
    this.number = number;
    this.isOkey = false; // Deck tarafından atanır
  }

  /** Taşı okey olarak işaretle */
  markAsOkey() {
    this.isOkey = true;
    return this;
  }

  /** Sadece sahte joker mi? (gerçek okey hariç) */
  get isJoker() {
    return this.isFakeJoker;
  }

  /** Okey aktif mi? */
  get isActiveOkey() {
    return this.isOkey;
  }

  /** Debug string */
  toString() {
    if (this.isFakeJoker) return '[JOKER]';
    if (this.isOkey) return `[${this.color}-${this.number}★]`;
    return `[${this.color}-${this.number}]`;
  }

  /** Client güvenli veri */
  toJSON() {
    return {
      id: this.id,
      color: this.color,
      number: this.number,
      isFakeJoker: this.isFakeJoker,
      isOkey: this.isOkey,
    };
  }
}

module.exports = { Tile, COLORS };