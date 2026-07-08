// server/testAI.js

const { Game } = require('./game/Game');

const game = new Game({
  gameId: 'ai-test-game',
  mode: '101',
});

game.addPlayer({ id: 'p1', name: 'Eren' });
game.addPlayer({ id: 'p2', name: 'AI-1', isAI: true });
game.addPlayer({ id: 'p3', name: 'AI-2', isAI: true });
game.addPlayer({ id: 'p4', name: 'AI-3', isAI: true });

game.start();

console.log('Oyun başladı.');
console.log('Başlangıç sırası:', game.currentPlayer.name);

if (!game.currentPlayer.isAI) {
  const human = game.currentPlayer;
  const discardTile = human.hand[0];

  console.log('\nBaşlangıç human olduğu için ilk taşı attırıyoruz...');
  console.log('Eren attı:', discardTile.toString());

  game.discardTile(human.id, discardTile.id);

  console.log('Yeni sıra:', game.currentPlayer.name);
}

console.log('\nAI oyuncular human turn gelene kadar oynatılıyor...');
const aiMoves = [];

while (game.state === 'playing' && game.currentPlayer?.isAI) {
  const move = game.playAITurnIfNeeded();

  if (!move) {
    break;
  }

  aiMoves.push(move);
}

for (const move of aiMoves) {
  const drewText = move.drawn
    ? `${move.drawn.color ?? 'joker'}-${move.drawn.number ?? ''}`
    : 'çekmedi';

  const discardedText = `${move.discarded.color ?? 'joker'}-${move.discarded.number ?? ''}`;

  console.log(`${move.playerName} oynadı | çekti: ${drewText} | attı: ${discardedText}`);
}

console.log('\nŞu an sıra:', game.currentPlayer.name);
console.log('Move log length:', game.moveLog.length);

console.log('\nOyuncular:');
for (const player of game.players) {
  console.log(`${player.name}: ${player.handSize} taş`);
}

console.log('\nDiscard top:', game.deck.peekDiscard()?.toString() ?? null);

console.log('\nState:');
console.dir(game.getStateFor('p1'), { depth: 2 });
