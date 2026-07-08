// server/game/index.js

const {
  Game,
  GAME_STATES,
  GAME_MODES,
  MODE_CONFIGS,
} = require('./Game');

const { Tile, COLORS } = require('./Tile');
const { Player } = require('./Player');
const { Deck } = require('./Deck');
const { HandAnalyzer } = require('./HandAnalyzer');
const { RackAnalyzer } = require('./RackAnalyzer');
const { AIPlayer } = require('./AIPlayer');

module.exports = {
  Game,
  GAME_STATES,
  GAME_MODES,
  MODE_CONFIGS,
  Tile,
  COLORS,
  Player,
  Deck,
  HandAnalyzer,
  RackAnalyzer,
  AIPlayer,
};
