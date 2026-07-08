// server/testModes.js

const { Game, GAME_MODES } = require('./game/Game');

function testMode(mode) {
  const game = new Game({
    gameId: `test-${mode}`,
    mode,
  });

  game.addPlayer({ id: 'p1', name: 'Eren' });
  game.addPlayer({ id: 'p2', name: 'AI-1', isAI: true });
  game.addPlayer({ id: 'p3', name: 'AI-2', isAI: true });
  game.addPlayer({ id: 'p4', name: 'AI-3', isAI: true });

  game.start();

  console.log('\n======================');
  console.log('Mod:', game.modeName || game.mode);
  console.log('Mode state:', game.getStateFor('p1').modeName);
  console.log('Başlayan:', game.currentPlayer.name);
  console.log('Oyuncu taş sayıları:');

  for (const player of game.players) {
    console.log(`${player.name}: ${player.handSize}`);
  }

  console.log('Kalan deste:', game.deck.remainingCount);
}

testMode(GAME_MODES.CLASSIC);
testMode(GAME_MODES.OKY101);