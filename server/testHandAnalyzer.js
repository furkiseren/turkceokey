// server/testHandAnalyzer.js

const { Tile } = require('./game/Tile');
const { HandAnalyzer } = require('./game/HandAnalyzer');

const analyzer = new HandAnalyzer();

const hand = [
  new Tile({ id: 'red-3-0', color: 'red', number: 3 }),
  new Tile({ id: 'red-4-0', color: 'red', number: 4 }),
  new Tile({ id: 'red-5-0', color: 'red', number: 5 }),

  new Tile({ id: 'blue-7-0', color: 'blue', number: 7 }),
  new Tile({ id: 'black-7-0', color: 'black', number: 7 }),
  new Tile({ id: 'yellow-7-0', color: 'yellow', number: 7 }),

  new Tile({ id: 'fake-joker-0', isFakeJoker: true }),

  new Tile({ id: 'red-10-0', color: 'red', number: 10 }),
  new Tile({ id: 'red-11-0', color: 'red', number: 11 }),

  new Tile({ id: 'blue-1-0', color: 'blue', number: 1 }),
];

const result = analyzer.analyze(hand);

console.dir(result, { depth: null });