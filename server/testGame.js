// server/testGame.js

const { Game } = require('./game/Game');

const game = new Game({
  gameId: 'test-game-1',
  mode: '101',
});

game.addPlayer({ id: 'p1', name: 'Eren' });
game.addPlayer({ id: 'p2', name: 'AI-1', isAI: true });
game.addPlayer({ id: 'p3', name: 'AI-2', isAI: true });
game.addPlayer({ id: 'p4', name: 'AI-3', isAI: true });

game.start();

console.log('Oyun başladı.');
console.log('Başlayan oyuncu:', game.currentPlayer.name);

const firstPlayer = game.currentPlayer;
const firstDiscard = firstPlayer.hand[0];

console.log('\nİlk oyuncu taş çekmeden taş atıyor...');
game.discardTile(firstPlayer.id, firstDiscard.id);

console.log('İlk taş atıldı:', firstDiscard.toString());
console.log('Yeni sıra:', game.currentPlayer.name);

const secondPlayer = game.currentPlayer;

console.log('\nSıradaki oyuncu taş çekmeden taş atmayı deniyor...');

try {
  const illegalDiscard = secondPlayer.hand[0];
  game.discardTile(secondPlayer.id, illegalDiscard.id);
  console.log('HATA: Bu satır çalışmamalıydı.');
} catch (error) {
  console.log('Beklenen hata:', error.message);
}

console.log('\nSıradaki oyuncu desteden taş çekiyor...');
const drawnTile = game.drawFromPile(secondPlayer.id);
console.log('Çekilen taş:', drawnTile.toString());
console.log(`${secondPlayer.name} taş sayısı:`, secondPlayer.handSize);

console.log('\nSıradaki oyuncu taş atıyor...');
const tileToDiscard = secondPlayer.hand[0];
game.discardTile(secondPlayer.id, tileToDiscard.id);

console.log('Atılan taş:', tileToDiscard.toString());
console.log(`${secondPlayer.name} taş sayısı:`, secondPlayer.handSize);
console.log('Yeni sıra:', game.currentPlayer.name);
console.log('Discard top:', game.deck.peekDiscard().toString());

console.log('\nFinal state:');
console.dir(game.getStateFor('p1'), { depth: 2 });