// debugAdmin.js

const ADMIN_PASSWORD = process.env.OKEY_ADMIN_PASSWORD || "";

function sanitizeGameForNormalPlayer(game, playerId) {
  // Normal oyuncuya sadece kendi eli ve public bilgiler gider.
  return {
    id: game.id,
    currentTurnPlayerId: game.currentTurnPlayerId,
    okeyTile: game.okeyTile,
    indicatorTile: game.indicatorTile,
    centerDiscard: game.centerDiscard,
    players: game.players.map(p => ({
      id: p.id,
      name: p.name,
      tileCount: p.rack.length,
      rack: p.id === playerId ? p.rack : null
    }))
  };
}

function fullAdminSnapshot(game) {
  // Admin/debug için her şey açık.
  return {
    id: game.id,
    currentTurnPlayerId: game.currentTurnPlayerId,
    okeyTile: game.okeyTile,
    indicatorTile: game.indicatorTile,

    drawPile: game.drawPile,
    discardPile: game.discardPile,
    centerDiscard: game.centerDiscard,

    players: game.players.map(p => ({
      id: p.id,
      name: p.name,
      socketId: p.socketId,
      rack: p.rack,
      score: p.score,
      isBot: p.isBot || false
    })),

    roundEnded: game.roundEnded,
    winnerPlayerId: game.winnerPlayerId || null
  };
}

function makeTile(color, number, extra = {}) {
  return {
    id: `debug_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    color,
    number,
    isFakeOkey: false,
    ...extra
  };
}

function installDebugAdmin(io, getGameByRoomId) {
  io.on("connection", (socket) => {
    socket.data.isAdmin = false;
    socket.data.adminRoomId = null;

    socket.on("admin:auth", ({ password, roomId }, cb) => {
      if (password !== ADMIN_PASSWORD) {
        cb?.({ ok: false, error: "BAD_PASSWORD" });
        return;
      }

      const game = getGameByRoomId(roomId);
      if (!game) {
        cb?.({ ok: false, error: "ROOM_NOT_FOUND" });
        return;
      }

      socket.data.isAdmin = true;
      socket.data.adminRoomId = roomId;

      cb?.({
        ok: true,
        snapshot: fullAdminSnapshot(game)
      });
    });

    function requireAdmin(cb) {
      if (!socket.data.isAdmin || !socket.data.adminRoomId) {
        cb?.({ ok: false, error: "NOT_ADMIN" });
        return null;
      }

      const game = getGameByRoomId(socket.data.adminRoomId);

      if (!game) {
        cb?.({ ok: false, error: "GAME_NOT_FOUND" });
        return null;
      }

      return game;
    }

    function sendAdminSnapshot(game, cb) {
      const snapshot = fullAdminSnapshot(game);
      cb?.({ ok: true, snapshot });
      socket.emit("admin:snapshot", snapshot);
    }

    socket.on("admin:getSnapshot", (payload, cb) => {
      const game = requireAdmin(cb);
      if (!game) return;

      sendAdminSnapshot(game, cb);
    });

    socket.on("admin:revealAll", (payload, cb) => {
      const game = requireAdmin(cb);
      if (!game) return;

      sendAdminSnapshot(game, cb);
    });

    socket.on("admin:drawTiles", ({ playerId, count = 1 }, cb) => {
      const game = requireAdmin(cb);
      if (!game) return;

      const player = game.players.find(p => p.id === playerId);
      if (!player) {
        cb?.({ ok: false, error: "PLAYER_NOT_FOUND" });
        return;
      }

      for (let i = 0; i < count; i++) {
        const tile = game.drawPile.shift();
        if (!tile) break;
        player.rack.push(tile);
      }

      sendAdminSnapshot(game, cb);
    });

    socket.on("admin:spawnTile", ({ playerId, color, number, isFakeOkey = false, isOkey = false }, cb) => {
      const game = requireAdmin(cb);
      if (!game) return;

      const player = game.players.find(p => p.id === playerId);
      if (!player) {
        cb?.({ ok: false, error: "PLAYER_NOT_FOUND" });
        return;
      }

      const tile = makeTile(color, number, {
        isFakeOkey,
        isOkey
      });

      player.rack.push(tile);

      sendAdminSnapshot(game, cb);
    });

    socket.on("admin:removeTileFromPlayer", ({ playerId, tileId }, cb) => {
      const game = requireAdmin(cb);
      if (!game) return;

      const player = game.players.find(p => p.id === playerId);
      if (!player) {
        cb?.({ ok: false, error: "PLAYER_NOT_FOUND" });
        return;
      }

      const index = player.rack.findIndex(t => t.id === tileId);
      if (index === -1) {
        cb?.({ ok: false, error: "TILE_NOT_FOUND" });
        return;
      }

      const [removed] = player.rack.splice(index, 1);

      sendAdminSnapshot(game, cb);
    });

    socket.on("admin:moveTile", ({ fromPlayerId, toPlayerId, tileId }, cb) => {
      const game = requireAdmin(cb);
      if (!game) return;

      const from = game.players.find(p => p.id === fromPlayerId);
      const to = game.players.find(p => p.id === toPlayerId);

      if (!from || !to) {
        cb?.({ ok: false, error: "PLAYER_NOT_FOUND" });
        return;
      }

      const index = from.rack.findIndex(t => t.id === tileId);
      if (index === -1) {
        cb?.({ ok: false, error: "TILE_NOT_FOUND" });
        return;
      }

      const [tile] = from.rack.splice(index, 1);
      to.rack.push(tile);

      sendAdminSnapshot(game, cb);
    });

    socket.on("admin:setNextDrawTile", ({ color, number, isFakeOkey = false, isOkey = false }, cb) => {
      const game = requireAdmin(cb);
      if (!game) return;

      const tile = makeTile(color, number, {
        isFakeOkey,
        isOkey
      });

      game.drawPile.unshift(tile);

      sendAdminSnapshot(game, cb);
    });

    socket.on("admin:forceFinish", ({ winnerPlayerId }, cb) => {
      const game = requireAdmin(cb);
      if (!game) return;

      game.roundEnded = true;
      game.winnerPlayerId = winnerPlayerId;

      io.to(game.id).emit("game:roundEnded", {
        winnerPlayerId,
        debugForced: true
      });

      sendAdminSnapshot(game, cb);
    });

    socket.on("admin:setTurn", ({ playerId }, cb) => {
      const game = requireAdmin(cb);
      if (!game) return;

      const player = game.players.find(p => p.id === playerId);
      if (!player) {
        cb?.({ ok: false, error: "PLAYER_NOT_FOUND" });
        return;
      }

      game.currentTurnPlayerId = playerId;

      io.to(game.id).emit("game:update", {
        currentTurnPlayerId: playerId
      });

      sendAdminSnapshot(game, cb);
    });

    socket.on("admin:shuffleRack", ({ playerId }, cb) => {
      const game = requireAdmin(cb);
      if (!game) return;

      const player = game.players.find(p => p.id === playerId);
      if (!player) {
        cb?.({ ok: false, error: "PLAYER_NOT_FOUND" });
        return;
      }

      player.rack.sort(() => Math.random() - 0.5);

      sendAdminSnapshot(game, cb);
    });

    socket.on("admin:clearRack", ({ playerId }, cb) => {
      const game = requireAdmin(cb);
      if (!game) return;

      const player = game.players.find(p => p.id === playerId);
      if (!player) {
        cb?.({ ok: false, error: "PLAYER_NOT_FOUND" });
        return;
      }

      player.rack = [];

      sendAdminSnapshot(game, cb);
    });
  });
}

module.exports = {
  installDebugAdmin,
  sanitizeGameForNormalPlayer,
  fullAdminSnapshot
};
