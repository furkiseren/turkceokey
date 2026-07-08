// PATCH_ID: RULES_ADMIN_LOBBY_101_FIX
// PATCH_ID: SET_DEOP_COMMAND
// PATCH_ID: EXIT_POPUP_AND_LAUNCHER_COMMAND
// PATCH_ID: ADMIN_PHASE1_AND_RACK_STATS
// PATCH_ID: CHAT_DRAWER_HALF_ISLAND
// PATCH_ID: CHAT_AND_SETTINGS_BUTTON_RIGHT
// PATCH_ID: RESTART_PERSIST_ACTIVE_GAMES
// PATCH_ID: PLAYER_PFP_IN_GAME
// PATCH_ID: PROFILE_UPLOAD_LIMIT_2MB
// PATCH_ID: PROFILE_IMAGE_UPLOAD_ENDPOINT_FIXED
// server/index.js

const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const { Server } = require('socket.io');
const cookieParser = require('cookie-parser');

const {
  SESSION_COOKIE_NAME,
  registerUser,
  verifyLogin,
  createSession,
  deleteSession,
  getUserBySessionToken,
  getUserFromSocket,
  setSessionCookie,
  clearSessionCookie,
  changeUserPassword,
  updateUserProfile,
  adminResetUserPassword,
  requireAdminUser,
  listUsersForAdmin,
  createUserAsAdmin,
  updateUserAsAdmin,
  setUserAdmin,
  recordFinishedGameStats,
  listMatchHistoryForUser,
  publicProfileByUsername,
  listMatchHistoryForUsername,
  sendFriendRequest,
  respondFriendRequest,
  listFriendsForUser,
} = require('./auth/authService');

const { Game, GAME_MODES, RackAnalyzer, Player } = require('./game');

const app = express();
const server = http.createServer(app);

app.use(cors({
  origin: true,
  credentials: true,
}));

app.use(cookieParser());


app.use((req, res, next) => {
  const config = readAdminConfig();
  const ip = getRequestIp(req);

  if (ip && config.ipBans.includes(ip)) {
    res.status(403).json({
      ok: false,
      error: 'IP banlı',
    });
    return;
  }

  next();
});


app.use(express.json({ limit: '6mb' }));

const io = new Server(server, {
  cors: {
    origin: true,
    credentials: true,
  },
});

const PORT = process.env.PORT || 3000;

const PROFILE_UPLOAD_DIR = path.join(__dirname, 'uploads', 'profile');
const PROFILE_UPLOAD_PUBLIC_PATH = '/uploads/profile';
const PROFILE_UPLOAD_MAX_BYTES = 2 * 1024 * 1024;
const PROFILE_UPLOAD_MIN_DIMENSION = 64;
const PROFILE_UPLOAD_MAX_DIMENSION = 2048;

fs.mkdirSync(PROFILE_UPLOAD_DIR, { recursive: true });

app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

function readProfileImageSize(buffer, extension) {
  if (extension === 'png') {
    const isPng = buffer.length >= 24
      && buffer[0] === 0x89
      && buffer[1] === 0x50
      && buffer[2] === 0x4e
      && buffer[3] === 0x47;

    if (!isPng) return null;

    return {
      width: buffer.readUInt32BE(16),
      height: buffer.readUInt32BE(20),
    };
  }

  if (extension === 'jpg') {
    let offset = 2;

    if (buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;

    while (offset + 8 < buffer.length) {
      if (buffer[offset] !== 0xff) return null;

      const marker = buffer[offset + 1];
      const blockLength = buffer.readUInt16BE(offset + 2);
      const isStartOfFrame = (marker >= 0xc0 && marker <= 0xc3)
        || (marker >= 0xc5 && marker <= 0xc7)
        || (marker >= 0xc9 && marker <= 0xcb)
        || (marker >= 0xcd && marker <= 0xcf);

      if (isStartOfFrame) {
        return {
          width: buffer.readUInt16BE(offset + 7),
          height: buffer.readUInt16BE(offset + 5),
        };
      }

      offset += 2 + blockLength;
    }
  }

  if (extension === 'webp') {
    const isWebp = buffer.length >= 30
      && buffer.toString('ascii', 0, 4) === 'RIFF'
      && buffer.toString('ascii', 8, 12) === 'WEBP';

    if (!isWebp) return null;

    const chunk = buffer.toString('ascii', 12, 16);

    if (chunk === 'VP8X' && buffer.length >= 30) {
      return {
        width: 1 + buffer.readUIntLE(24, 3),
        height: 1 + buffer.readUIntLE(27, 3),
      };
    }

    if (chunk === 'VP8 ' && buffer.length >= 30) {
      return {
        width: buffer.readUInt16LE(26) & 0x3fff,
        height: buffer.readUInt16LE(28) & 0x3fff,
      };
    }

    if (chunk === 'VP8L' && buffer.length >= 25 && buffer[20] === 0x2f) {
      const bits = buffer.readUInt32LE(21);
      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >> 14) & 0x3fff) + 1,
      };
    }
  }

  return null;
}

function assertProfileImageSize(buffer, extension) {
  const size = readProfileImageSize(buffer, extension);

  if (!size) {
    throw new Error('Gecersiz gorsel dosyasi');
  }

  const valid = size.width >= PROFILE_UPLOAD_MIN_DIMENSION
    && size.height >= PROFILE_UPLOAD_MIN_DIMENSION
    && size.width <= PROFILE_UPLOAD_MAX_DIMENSION
    && size.height <= PROFILE_UPLOAD_MAX_DIMENSION;

  if (!valid) {
    throw new Error('Profil fotografi 64x64 - 2048x2048 olmali');
  }
}

const games = new Map();
const rackAnalyzer = new RackAnalyzer();
const aiProcessingGames = new Set();

const sessions = new Map();
const socketUserMap = new Map();
const disconnectTimers = new Map();
const turnTimers = new Map();

const DISCONNECT_ROOM_CLOSE_MS = 5 * 60 * 1000;

const ACTIVE_GAMES_SAVE_DIR = path.join(__dirname, 'data');
const ACTIVE_GAMES_SAVE_FILE = path.join(ACTIVE_GAMES_SAVE_DIR, 'active-games.json');
const ACTIVE_GAMES_SAVE_VERSION = 1;

fs.mkdirSync(ACTIVE_GAMES_SAVE_DIR, { recursive: true });


const ADMIN_CONFIG_FILE = path.join(ACTIVE_GAMES_SAVE_DIR, 'admin-config.json');

const DEFAULT_ADMIN_CONFIG = {
  modes: {
    classic: {
      status: 'open',
      visible: true,
      disabled: false,
      label: 'Normal Okey',
      note: '',
    },
    101: {
      status: 'open',
      visible: true,
      disabled: false,
      label: '101 Okey',
      note: '',
    },
  },
  layout: {
    tableOffsetX: 0,
    tableOffsetY: 0,
    rackOffsetY: 0,
  },
  ipBans: [],
};

function readAdminConfig() {
  try {
    if (!fs.existsSync(ADMIN_CONFIG_FILE)) {
      fs.writeFileSync(ADMIN_CONFIG_FILE, JSON.stringify(DEFAULT_ADMIN_CONFIG, null, 2), 'utf8');
      return { ...DEFAULT_ADMIN_CONFIG };
    }

    const parsed = JSON.parse(fs.readFileSync(ADMIN_CONFIG_FILE, 'utf8'));
    return {
      ...DEFAULT_ADMIN_CONFIG,
      ...parsed,
      modes: {
        ...DEFAULT_ADMIN_CONFIG.modes,
        ...(parsed.modes || {}),
      },
      layout: {
        ...DEFAULT_ADMIN_CONFIG.layout,
        ...(parsed.layout || {}),
      },
      ipBans: Array.isArray(parsed.ipBans) ? parsed.ipBans : [],
    };
  } catch (error) {
    console.error('Admin config okunamadı:', error.message);
    return { ...DEFAULT_ADMIN_CONFIG };
  }
}


function normalizeModeStatus(modeConfig = {}) {
  if (modeConfig.status === 'open' || modeConfig.status === 'closed' || modeConfig.status === 'hidden') {
    return modeConfig.status;
  }

  if (modeConfig.visible === false) return 'hidden';
  if (modeConfig.disabled === true) return 'closed';
  return 'open';
}


function writeAdminConfig(config) {
  const next = {
    ...DEFAULT_ADMIN_CONFIG,
    ...config,
    modes: {
      ...DEFAULT_ADMIN_CONFIG.modes,
      ...(config.modes || {}),
    },
    layout: {
      ...DEFAULT_ADMIN_CONFIG.layout,
      ...(config.layout || {}),
    },
    ipBans: Array.isArray(config.ipBans) ? config.ipBans : [],
  };

  fs.writeFileSync(ADMIN_CONFIG_FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}


function publicAdminConfig(config = readAdminConfig()) {
  const modes = {};

  for (const [modeId, modeConfig] of Object.entries(config.modes || {})) {
    const status = normalizeModeStatus(modeConfig);
    modes[modeId] = {
      ...modeConfig,
      status,
      visible: status !== 'hidden',
      disabled: status === 'closed',
    };
  }

  return {
    modes,
    layout: config.layout || {},
  };
}


function getRequestIp(req) {
  const forwarded = req.headers['x-forwarded-for'];

  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }

  return req.socket?.remoteAddress || req.ip || '';
}

function requireAdminRequest(req) {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  const user = getUserBySessionToken(token);

  if (!user) {
    throw new Error('Giriş yapılmamış');
  }

  requireAdminUser(user.id);

  return user;
}

function sanitizeModeConfig(modes = {}) {
  const next = {};

  for (const modeId of Object.keys(DEFAULT_ADMIN_CONFIG.modes)) {
    const incoming = modes[modeId] || {};
    const status = normalizeModeStatus(incoming);

    next[modeId] = {
      status,
      visible: status !== 'hidden',
      disabled: status === 'closed',
      label: String(incoming.label || DEFAULT_ADMIN_CONFIG.modes[modeId].label).slice(0, 40),
      note: String(incoming.note || '').slice(0, 120),
    };
  }

  return next;
}


const AI_NAMES = [
  'Nil',
  'Kerem',
  'Ada',
  'Deniz',
  'Ece',
  'Mert',
  'Zeynep',
  'Arda',
  'Mina',
  'Kaan',
  'Lara',
  'Emir',
  'Ela',
  'Bora',
  'Duru',
  'Can',
];


function serializeActiveGames() {
  return {
    version: ACTIVE_GAMES_SAVE_VERSION,
    savedAt: Date.now(),
    games: [...games.values()].map(game => game.serialize()),
  };
}

function saveActiveGames() {
  try {
    const snapshot = serializeActiveGames();
    fs.writeFileSync(ACTIVE_GAMES_SAVE_FILE, JSON.stringify(snapshot, null, 2), 'utf8');
  } catch (error) {
    console.error('Aktif oyunlar kaydedilemedi:', error.message);
  }
}

function loadActiveGames() {
  try {
    if (!fs.existsSync(ACTIVE_GAMES_SAVE_FILE)) {
      return;
    }

    const raw = fs.readFileSync(ACTIVE_GAMES_SAVE_FILE, 'utf8');
    if (!raw.trim()) return;

    const snapshot = JSON.parse(raw);
    const savedGames = Array.isArray(snapshot.games) ? snapshot.games : [];

    for (const savedGame of savedGames) {
      try {
        const game = Game.fromJSON(savedGame);

        if (!game?.gameId || games.has(game.gameId)) {
          continue;
        }

        games.set(game.gameId, game);
      } catch (error) {
        console.error('Bir oyun geri yüklenemedi:', error.message);
      }
    }

    console.log(`Aktif oyun yükleme tamamlandı: ${games.size} oyun`);
  } catch (error) {
    console.error('Aktif oyunlar yüklenemedi:', error.message);
  }
}


function createGameId() {
  return `game-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

function createUserId() {
  return `user-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
}

function createRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';

    for (let i = 0; i < 5; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }

    const exists = [...games.values()].some(game => game.roomCode === code);

    if (!exists) return code;
  }

  return String(Date.now()).slice(-5);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function getRandomAIName(game) {
  const usedNames = new Set(game.players.map(player => player.name));
  const available = AI_NAMES.filter(name => !usedNames.has(name));

  if (available.length > 0) {
    return available[Math.floor(Math.random() * available.length)];
  }

  return `AI-${game.players.filter(player => player.isAI).length + 1}`;
}


function safeTileJSON(tile) {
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


function getSessionBySocket(socket) {
  const userId = socketUserMap.get(socket.id);

  if (!userId) {
    throw new Error('Giriş yapılmamış');
  }

  const session = sessions.get(userId);

  if (!session) {
    throw new Error('Oturum bulunamadı');
  }

  return session;
}

function findGameByRoomCode(roomCode) {
  const normalizedCode = String(roomCode || '').trim().toUpperCase();

  return [...games.values()].find(game => game.roomCode === normalizedCode) ?? null;
}

function isHost(game, userId) {
  return game.hostId === userId;
}

function isAdminUser(userId) {
  try {
    requireAdminUser(userId);
    return true;
  } catch {
    return false;
  }
}

function requireHost(game, userId) {
  if (!isHost(game, userId) && !isAdminUser(userId)) {
    throw new Error('Bu işlem için lobi yöneticisi olmalısın');
  }
}

function getPlayerSnapshotForRoomList(game, player) {
  const session = sessions.get(player.id);

  return {
    id: player.id,
    username: player.isAI && !player.isAFKAI ? '' : (session?.username || player.username || ''),
    name: player.name,
    profileImage: player.isAI && !player.isAFKAI ? '' : (session?.profileImage || ''),
    isAI: player.isAI,
    isAFKAI: Boolean(player.isAFKAI),
    connected: player.isAI && !player.isAFKAI ? true : Boolean(session?.connected),
    isHost: game.hostId === player.id,
  };
}

function getPublicRoomList() {
  return [...games.values()].map(game => ({
    gameId: game.gameId,
    roomCode: game.roomCode,
    hostId: game.hostId,
    mode: game.mode,
    modeName: game.modeConfig?.name ?? game.mode,
    state: game.state,
    turnDurationMs: game.turnDurationMs || 0,
    playerCount: game.players.length,
    humanPlayerCount: game.players.filter(player => !player.isAI).length,
    aiPlayerCount: game.players.filter(player => player.isAI).length,
    players: game.players.map(player => getPlayerSnapshotForRoomList(game, player)),
  }));
}

function emitRoomsList() {
  saveActiveGames();

  io.emit('rooms:update', {
    rooms: getPublicRoomList(),
  });
}

function decorateStateForUser(game, userId) {
  const state = game.getStateFor(userId);

  return {
    ...state,
    roomCode: game.roomCode,
    hostId: game.hostId,
    isHost: game.hostId === userId,
    players: state.players.map(player => {
      const session = sessions.get(player.id);

      return {
        ...player,
        username: player.isAI && !player.isAFKAI ? '' : (session?.username || player.username || ''),
        profileImage: player.isAI && !player.isAFKAI ? '' : (session?.profileImage || ''),
        connected: player.isAI && !player.isAFKAI ? true : Boolean(session?.connected),
        isHost: game.hostId === player.id,
      };
    }),
  };
}

function getHumanPlayerSessions(game) {
  return game.players
    .filter(player => !player.isAI)
    .map(player => sessions.get(player.id))
    .filter(Boolean);
}

function emitStateToHumanPlayers(game) {
  if (game?.state === 'finished') {
    try {
      recordFinishedGameStats(game);
    } catch (error) {
      console.error('MaÃ§ istatistikleri kaydedilemedi:', error.message);
    }
  }

  saveActiveGames();

  for (const player of game.players) {
    if (player.isAI && !player.isAFKAI) continue;

    const session = sessions.get(player.id);

    if (!session?.socketId || !session.connected) continue;

    io.to(session.socketId).emit('game:state', decorateStateForUser(game, player.id));
  }

  scheduleTurnTimer(game);
}

function clearTurnTimer(gameId) {
  const timer = turnTimers.get(gameId);

  if (timer) {
    clearTimeout(timer);
    turnTimers.delete(gameId);
  }
}

function scheduleTurnTimer(game) {
  if (!game?.gameId) return;

  clearTurnTimer(game.gameId);

  if (game.state !== 'playing' || !game.turnDurationMs || !game.turnStartedAt) {
    return;
  }

  const remaining = Math.max(250, (game.turnStartedAt + game.turnDurationMs) - Date.now());

  const timer = setTimeout(() => {
    const currentGame = games.get(game.gameId);

    if (!currentGame || currentGame.state !== 'playing' || !currentGame.turnDurationMs) return;

    const deadline = (currentGame.turnStartedAt || 0) + currentGame.turnDurationMs;

    if (Date.now() < deadline) {
      scheduleTurnTimer(currentGame);
      return;
    }

    try {
      const move = currentGame.forceTimeoutTurn();

      if (move) {
        io.to(currentGame.gameId).emit('game:toast', {
          message: `${move.playerName || 'Oyuncu'} süre dolduğu için taş attı`,
        });
      }

      emitStateToHumanPlayers(currentGame);
      emitRoomsList();
      processAITurnsWithDelay(currentGame);
    } catch (error) {
      console.error('Süre hamlesi başarısız:', error.message);
    }
  }, remaining);

  turnTimers.set(game.gameId, timer);
}

function emitRoomClosed(gameId, reason = 'Oda kapandı') {
  const game = games.get(gameId);

  if (!game) return;

  for (const session of getHumanPlayerSessions(game)) {
    if (session?.socketId) {
      io.to(session.socketId).emit('game:closed', {
        gameId,
        reason,
      });
    }

    session.activeGameId = null;
  }

  clearDisconnectTimer(gameId);
  clearTurnTimer(gameId);
  games.delete(gameId);
  saveActiveGames();
  emitRoomsList();
}

function clearDisconnectTimer(gameId) {
  const timer = disconnectTimers.get(gameId);

  if (timer) {
    clearTimeout(timer);
    disconnectTimers.delete(gameId);
  }
}

function scheduleRoomCloseAfterDisconnect(gameId) {
  clearDisconnectTimer(gameId);

  const timer = setTimeout(() => {
    const game = games.get(gameId);

    if (!game) return;

    const hasDisconnectedHuman = game.players.some(player => {
      if (player.isAI) return false;

      const session = sessions.get(player.id);

      return !session || !session.connected;
    });

    if (hasDisconnectedHuman) {
      emitRoomClosed(gameId, 'Bir oyuncu 5 dakika içinde geri dönmediği için oda kapandı');
    }
  }, DISCONNECT_ROOM_CLOSE_MS);

  disconnectTimers.set(gameId, timer);
}

function maybeCloseRoomIfNoHumans(gameId) {
  const game = games.get(gameId);

  if (!game) return;

  const humanPlayers = game.players.filter(player => !player.isAI);

  if (humanPlayers.length === 0) {
    emitRoomClosed(gameId, 'Odada gerçek oyuncu kalmadığı için oda kapandı');
  }
}

function assignNewHostIfNeeded(game) {
  if (game.players.some(player => player.id === game.hostId && !player.isAI)) {
    return;
  }

  const nextHuman = game.players.find(player => !player.isAI);

  game.hostId = nextHuman?.id ?? null;
}

function shouldReplaceLeavingPlayerWithAI(game, targetPlayerId) {
  if (game.state !== 'playing') {
    return false;
  }

  const targetPlayer = game.players.find(player => player.id === targetPlayerId);

  if (!targetPlayer || targetPlayer.isAI) {
    return false;
  }

  const remainingHumanCount = game.players.filter(player => {
    return !player.isAI && player.id !== targetPlayerId;
  }).length;

  return remainingHumanCount > 0;
}

function createReplacementAI(game, removedPlayer) {
  const aiName = getRandomAIName(game);

  const ai = new Player({
    id: `ai-${game.gameId}-replacement-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    name: aiName,
    isAI: true,
  });

  // Oyuncunun koltuğunu ve elini AI devralır.
  ai.hand = removedPlayer.hand;
  ai.hasDrawn = removedPlayer.hasDrawn;

  return ai;
}

function removePlayerFromGame(game, targetPlayerId, options = {}) {
  const {
    notifyKicked = false,
    replaceWithAI = false,
  } = options;

  const index = game.players.findIndex(player => player.id === targetPlayerId);

  if (index === -1) {
    return null;
  }

  const removedPlayer = game.players[index];

  if (!removedPlayer.isAI) {
    const session = sessions.get(removedPlayer.id);

    if (session) {
      session.activeGameId = null;

      if (notifyKicked && session.socketId) {
        io.to(session.socketId).emit('game:kicked', {
          gameId: game.gameId,
          reason: 'Lobi yöneticisi seni odadan çıkardı',
        });
      }
    }
  }

  if (replaceWithAI && shouldReplaceLeavingPlayerWithAI(game, targetPlayerId)) {
    const replacementAI = createReplacementAI(game, removedPlayer);

    game.players[index] = replacementAI;

    if (game.discardHistoryByPlayer) {
      game.discardHistoryByPlayer.delete(removedPlayer.id);
      game.discardHistoryByPlayer.set(replacementAI.id, []);
    }

    if (game.hostId === removedPlayer.id) {
      assignNewHostIfNeeded(game);
    }

    return {
      removedPlayer,
      replacementAI,
      replaced: true,
    };
  }

  game.players.splice(index, 1);

  if (game.currentTurnIdx >= game.players.length) {
    game.currentTurnIdx = 0;
  }

  if (game.openingPlayerIdx !== null && game.openingPlayerIdx >= game.players.length) {
    game.openingPlayerIdx = 0;
  }

  if (game.hostId === removedPlayer.id) {
    assignNewHostIfNeeded(game);
  }

  return {
    removedPlayer,
    replacementAI: null,
    replaced: false,
  };
}

async function processAITurnsWithDelay(game, delayMs = 4000) {
  if (!game || aiProcessingGames.has(game.gameId)) {
    return;
  }

  aiProcessingGames.add(game.gameId);

  try {
    while (game.state === 'playing' && game.currentPlayer?.isAI) {
      await sleep(delayMs);

      if (game.state !== 'playing' || !game.currentPlayer?.isAI) {
        break;
      }

      const move = game.playAITurnIfNeeded();

      emitStateToHumanPlayers(game);

      io.to(game.gameId).emit('game:aiMove', {
        gameId: game.gameId,
        move,
      });

      if (game.state === 'finished') {
        emitStateToHumanPlayers(game);
        break;
      }
    }
  } catch (error) {
    console.error('AI işlem hatası:', error.message);
  } finally {
    aiProcessingGames.delete(game.gameId);
  }
}

app.get('/', (req, res) => {
  res.json({
    ok: true,
    message: 'Okey server çalışıyor',
  });
});

app.get('/rooms', (req, res) => {
  res.json({
    ok: true,
    rooms: getPublicRoomList(),
  });
});


app.get('/config', (req, res) => {
  const config = readAdminConfig();

  res.json({
    ok: true,
    config: publicAdminConfig(config),
  });
});


app.post('/auth/register', (req, res) => {
  try {
    const user = registerUser({
      username: req.body.username,
      password: req.body.password,
      displayName: req.body.displayName,
    });

    const session = createSession(user.id);
    setSessionCookie(res, session.token);

    res.status(201).json({
      ok: true,
      user,
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});

app.post('/auth/login', (req, res) => {
  try {
    const user = verifyLogin({
      username: req.body.username,
      password: req.body.password,
    });

    const session = createSession(user.id);
    setSessionCookie(res, session.token);

    res.json({
      ok: true,
      user,
    });
  } catch (error) {
    res.status(401).json({
      ok: false,
      error: error.message,
    });
  }
});

app.post('/auth/logout', (req, res) => {
  try {
    const token = req.cookies?.[SESSION_COOKIE_NAME];

    if (token) {
      deleteSession(token);
    }

    clearSessionCookie(res);

    res.json({
      ok: true,
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});

app.post('/auth/change-password', (req, res) => {
  try {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    const user = getUserBySessionToken(token);

    if (!user) {
      res.status(401).json({
        ok: false,
        error: 'Giriş yapılmamış',
      });

      return;
    }

    changeUserPassword({
      userId: user.id,
      currentPassword: req.body.currentPassword,
      newPassword: req.body.newPassword,
    });

    clearSessionCookie(res);

    res.json({
      ok: true,
      message: 'Şifre değiştirildi. Lütfen tekrar giriş yap.',
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});



app.post('/auth/profile-image', (req, res) => {
  try {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    const user = getUserBySessionToken(token);

    if (!user) {
      res.status(401).json({
        ok: false,
        error: 'Giriş yapılmamış',
      });

      return;
    }

    const dataUrl = String(req.body?.imageData || '');
    const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);

    if (!match) {
      throw new Error('Geçersiz görsel formatı');
    }

    const extension = match[1] === 'jpeg' ? 'jpg' : match[1];
    const buffer = Buffer.from(match[2], 'base64');

    if (buffer.length > PROFILE_UPLOAD_MAX_BYTES) {
      throw new Error('Profil fotoğrafı en fazla 2 MB olmalı');
    }

    assertProfileImageSize(buffer, extension);

    const filename = `${user.id}-${Date.now()}.${extension}`;
    const filePath = path.join(PROFILE_UPLOAD_DIR, filename);

    fs.writeFileSync(filePath, buffer);

    const profileImage = `${PROFILE_UPLOAD_PUBLIC_PATH}/${filename}`;

    const updatedUser = updateUserProfile({
      userId: user.id,
      displayName: user.displayName,
      profileImage,
    });

    const session = sessions.get(user.id);

    if (session) {
      session.name = updatedUser.displayName;
      session.profileImage = updatedUser.profileImage || '';

      if (session.activeGameId && games.has(session.activeGameId)) {
        const activeGame = games.get(session.activeGameId);
        const activePlayer = activeGame.players.find(player => player.id === user.id);

        if (activePlayer && !activePlayer.isAI) {
          activePlayer.name = updatedUser.displayName;
        }

        emitStateToHumanPlayers(activeGame);
        emitRoomsList();
      }
    }

    res.json({
      ok: true,
      user: updatedUser,
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});


app.post('/auth/profile', (req, res) => {
  try {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    const user = getUserBySessionToken(token);

    if (!user) {
      res.status(401).json({
        ok: false,
        error: 'Giriş yapılmamış',
      });

      return;
    }

    const updatedUser = updateUserProfile({
      userId: user.id,
      displayName: req.body.displayName,
      profileImage: req.body.profileImage,
    });

    const session = sessions.get(user.id);

    if (session) {
      session.name = updatedUser.displayName;
      session.profileImage = updatedUser.profileImage || '';

      if (session.activeGameId && games.has(session.activeGameId)) {
        const activeGame = games.get(session.activeGameId);
        const activePlayer = activeGame.players.find(player => player.id === user.id);

        if (activePlayer && !activePlayer.isAI) {
          activePlayer.name = updatedUser.displayName;
        }

        emitStateToHumanPlayers(activeGame);
        emitRoomsList();
      }
    }

    res.json({
      ok: true,
      user: updatedUser,
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});


app.post('/auth/admin/reset-password', (req, res) => {
  try {
    const adminSecret = req.headers['x-admin-secret'];

    if (!process.env.ADMIN_SECRET || adminSecret !== process.env.ADMIN_SECRET) {
      res.status(403).json({
        ok: false,
        error: 'Admin yetkisi yok',
      });

      return;
    }

    const user = adminResetUserPassword({
      username: req.body.username,
      newPassword: req.body.newPassword,
    });

    res.json({
      ok: true,
      user,
      message: 'Şifre sıfırlandı',
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});

app.get('/auth/me', (req, res) => {
  try {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    const user = getUserBySessionToken(token);

    if (!user) {
      res.status(401).json({
        ok: false,
        error: 'Giriş yapılmamış',
      });

      return;
    }

    res.json({
      ok: true,
      user,
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});

app.get('/auth/match-history', (req, res) => {
  try {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    const user = getUserBySessionToken(token);

    if (!user) {
      res.status(401).json({
        ok: false,
        error: 'GiriÅŸ yapÄ±lmamÄ±ÅŸ',
      });

      return;
    }

    res.json({
      ok: true,
      matches: listMatchHistoryForUser(user.id, req.query.limit || 20),
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});

app.get('/profiles/:username', (req, res) => {
  try {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    const viewer = getUserBySessionToken(token);

    res.json({
      ok: true,
      profile: publicProfileByUsername({
        username: req.params.username,
        viewerId: viewer?.id || '',
      }),
      matches: listMatchHistoryForUsername({
        username: req.params.username,
        limit: req.query.limit || 20,
      }),
    });
  } catch (error) {
    res.status(404).json({
      ok: false,
      error: error.message,
    });
  }
});

app.get('/friends', (req, res) => {
  try {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    const user = getUserBySessionToken(token);

    if (!user) {
      res.status(401).json({
        ok: false,
        error: 'Giris yapilmamis',
      });

      return;
    }

    res.json({
      ok: true,
      friends: listFriendsForUser(user.id),
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});

app.post('/friends/request', (req, res) => {
  try {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    const user = getUserBySessionToken(token);

    if (!user) {
      res.status(401).json({
        ok: false,
        error: 'Giris yapilmamis',
      });

      return;
    }

    const result = sendFriendRequest({
      requesterId: user.id,
      username: req.body.username,
    });

    res.json({
      ok: true,
      result,
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});

app.post('/friends/respond', (req, res) => {
  try {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    const user = getUserBySessionToken(token);

    if (!user) {
      res.status(401).json({
        ok: false,
        error: 'Giris yapilmamis',
      });

      return;
    }

    const result = respondFriendRequest({
      userId: user.id,
      requestId: req.body.requestId,
      action: req.body.action,
    });

    res.json({
      ok: true,
      result,
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});


// -----------------------------------------------------------------------------
// DEV-ONLY CHEAT / ADMIN DEBUG PANEL SUPPORT
// -----------------------------------------------------------------------------
// Lokal test içindir. Production'da yanlışlıkla açık kalmasın diye NODE_ENV=production
// iken otomatik kapanır. Production'da illa açmak istersen OKEY_CHEAT_ENABLED=1 ver.
const OKEY_CHEAT_PASSWORD = process.env.OKEY_CHEAT_PASSWORD || '';
const OKEY_CHEAT_ENABLED = process.env.OKEY_CHEAT_ENABLED === '1' || process.env.NODE_ENV !== 'production';


app.get('/dev-cheats.js', (req, res) => {
  if (!OKEY_CHEAT_ENABLED) {
    res.status(404).type('text/plain').send('Cheat disabled');
    return;
  }

  res.type('application/javascript').sendFile(path.join(__dirname, 'dev-cheats.js'));
});

function isCheatAdmin(socket) {
  return Boolean(socket.data?.okeyCheatAdmin);
}

function findGameForCheat(gameIdOrRoomCode) {
  const key = String(gameIdOrRoomCode || '').trim();

  if (!key) return null;

  return games.get(key) || findGameByRoomCode(key) || null;
}

function tileToPlain(tile) {
  if (!tile) return null;

  if (typeof tile.toJSON === 'function') {
    return tile.toJSON();
  }

  return {
    ...tile,
  };
}

function getDeckArray(game) {
  // game.js dosyasındaki alan adı değişirse burada tek yerden yakalamaya çalışıyoruz.
  const candidates = [
    game?.deck?.tiles,
    game?.deck?.pile,
    game?.deck?.drawPile,
    game?.deck?.remainingTiles,
    game?.drawPile,
    game?.pile,
  ];

  return candidates.find(Array.isArray) || null;
}

function getDiscardArray(game) {
  const candidates = [
    game?.discardPile,
    game?.deck?.discardPile,
    game?.discardedTiles,
    game?.centerDiscard,
  ];

  return candidates.find(Array.isArray) || null;
}

function getPlayerHand(player) {
  if (!player) return null;

  if (Array.isArray(player.hand)) return player.hand;
  if (Array.isArray(player.rack)) return player.rack;
  if (Array.isArray(player.tiles)) return player.tiles;

  return null;
}

function createCheatTile({ color, number, value, type, isFakeOkey = false, isOkey = false }) {
  const tile = {
    id: `cheat-${Date.now()}-${Math.floor(Math.random() * 1000000)}`,
    color: color || type || 'black',
    number: Number(number ?? value ?? 1),
    isFakeOkey: Boolean(isFakeOkey),
    isOkey: Boolean(isOkey),
    toJSON() {
      return {
        id: this.id,
        color: this.color,
        number: this.number,
        isFakeOkey: this.isFakeOkey,
        isOkey: this.isOkey,
      };
    },
  };

  return tile;
}

function getCheatSnapshot(game) {
  const deckArray = getDeckArray(game);
  const discardArray = getDiscardArray(game);

  return {
    gameId: game.gameId,
    roomCode: game.roomCode,
    hostId: game.hostId,
    mode: game.mode,
    state: game.state,
    currentTurnIdx: game.currentTurnIdx,
    currentPlayerId: game.currentPlayer?.id ?? null,
    openingPlayerIdx: game.openingPlayerIdx,
    indicatorTile: tileToPlain(game.deck?.indicatorTile ?? game.indicatorTile),
    okeyTile: tileToPlain(game.deck?.okeyTile ?? game.okeyTile),
    discardTop: tileToPlain(game.discardTop ?? game.topDiscardTile ?? discardArray?.[discardArray.length - 1]),
    deckCount: deckArray?.length ?? null,
    nextDrawTiles: deckArray ? deckArray.slice(0, 40).map(tileToPlain) : [],
    discardPile: discardArray ? discardArray.map(tileToPlain) : [],
    players: game.players.map((player, index) => {
      const hand = getPlayerHand(player) || [];

      return {
        id: player.id,
        name: player.name,
        index,
        isAI: player.isAI,
        connected: player.isAI ? true : Boolean(sessions.get(player.id)?.connected),
        hasDrawn: player.hasDrawn,
        score: player.score,
        handCount: hand.length,
        hand: hand.map(tileToPlain),
      };
    }),
  };
}

function emitCheatUpdate(socket, game, callback, extra = {}) {
  const snapshot = getCheatSnapshot(game);

  socket.emit('cheat:snapshot', snapshot);

  callback?.({
    ok: true,
    ...extra,
    snapshot,
  });
}

function requireCheatAdminGame(socket, gameIdOrRoomCode, callback) {
  if (!OKEY_CHEAT_ENABLED) {
    callback?.({ ok: false, error: 'CHEAT_DISABLED' });
    return null;
  }

  if (!isCheatAdmin(socket)) {
    callback?.({ ok: false, error: 'CHEAT_NOT_AUTHED' });
    return null;
  }

  const game = findGameForCheat(gameIdOrRoomCode || socket.data.okeyCheatGameId);

  if (!game) {
    callback?.({ ok: false, error: 'GAME_NOT_FOUND' });
    return null;
  }

  socket.data.okeyCheatGameId = game.gameId;
  return game;
}

function findCheatPlayer(game, playerId) {
  return game.players.find(player => player.id === playerId) || null;
}

function emitGameAfterCheat(game) {
  emitStateToHumanPlayers(game);
  emitRoomsList();
  processAITurnsWithDelay(game);
}


app.get('/admin/me', (req, res) => {
  try {
    const user = requireAdminRequest(req);

    res.json({
      ok: true,
      user,
      config: readAdminConfig(),
    });
  } catch (error) {
    res.status(403).json({
      ok: false,
      error: error.message,
    });
  }
});

app.get('/admin/users', (req, res) => {
  try {
    requireAdminRequest(req);

    res.json({
      ok: true,
      users: listUsersForAdmin(),
    });
  } catch (error) {
    res.status(403).json({
      ok: false,
      error: error.message,
    });
  }
});

app.get('/admin/rooms', (req, res) => {
  try {
    requireAdminRequest(req);

    res.json({
      ok: true,
      rooms: getPublicRoomList(),
    });
  } catch (error) {
    res.status(403).json({
      ok: false,
      error: error.message,
    });
  }
});

app.post('/admin/users/create', (req, res) => {
  try {
    requireAdminRequest(req);

    const user = createUserAsAdmin({
      username: req.body.username,
      password: req.body.password,
      displayName: req.body.displayName,
      isAdmin: req.body.isAdmin,
    });

    res.json({
      ok: true,
      user,
      users: listUsersForAdmin(),
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});

app.post('/admin/users/update', (req, res) => {
  try {
    const admin = requireAdminRequest(req);

    if (req.body.userId === admin.id && req.body.isAdmin === false) {
      throw new Error('Kendi admin yetkini buradan kapatma');
    }

    const user = updateUserAsAdmin({
      userId: req.body.userId,
      displayName: req.body.displayName,
      profileImage: req.body.profileImage,
      isAdmin: req.body.isAdmin,
      isBanned: req.body.isBanned,
      banReason: req.body.banReason,
    });

    const session = sessions.get(user.id);

    if (session) {
      session.name = user.displayName;
      session.profileImage = user.profileImage || '';

      if (user.isBanned && session.socketId) {
        io.to(session.socketId).emit('game:closed', {
          reason: user.banReason ? `Banlandın: ${user.banReason}` : 'Banlandın',
        });
      }
    }

    res.json({
      ok: true,
      user,
      users: listUsersForAdmin(),
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});

app.post('/admin/users/kick', (req, res) => {
  try {
    requireAdminRequest(req);

    const { userId } = req.body;
    const session = sessions.get(userId);

    if (!session?.activeGameId || !games.has(session.activeGameId)) {
      throw new Error('Kullanıcı aktif odada değil');
    }

    const game = games.get(session.activeGameId);
    removePlayerFromGame(game, userId, {
      notifyKicked: true,
      replaceWithAI: true,
    });

    if (session.socketId) {
      io.to(session.socketId).emit('game:closed', {
        reason: 'Admin seni odadan çıkardı',
      });
    }

    emitStateToHumanPlayers(game);
    emitRoomsList();

    res.json({
      ok: true,
      rooms: getPublicRoomList(),
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});

app.post('/admin/rooms/close', (req, res) => {
  try {
    requireAdminRequest(req);

    const gameId = String(req.body.gameId || '').trim();
    const game = games.get(gameId);

    if (!game) {
      throw new Error('Oda bulunamadÄ±');
    }

    emitRoomClosed(gameId, 'Admin odayÄ± kapattÄ±');

    res.json({
      ok: true,
      rooms: getPublicRoomList(),
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});

app.post('/admin/config', (req, res) => {
  try {
    requireAdminRequest(req);

    const current = readAdminConfig();
    const config = writeAdminConfig({
      ...current,
      modes: req.body.modes ? sanitizeModeConfig(req.body.modes) : current.modes,
      layout: req.body.layout || current.layout,
    });

    io.emit('admin:configUpdate', {
      config: publicAdminConfig(config),
    });

    res.json({
      ok: true,
      config,
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});

app.post('/admin/ip-ban', (req, res) => {
  try {
    requireAdminRequest(req);

    const config = readAdminConfig();
    const ip = String(req.body.ip || '').trim();

    if (!ip) {
      throw new Error('IP gerekli');
    }

    if (!config.ipBans.includes(ip)) {
      config.ipBans.push(ip);
    }

    writeAdminConfig(config);

    res.json({
      ok: true,
      config,
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});

app.post('/admin/ip-pardon', (req, res) => {
  try {
    requireAdminRequest(req);

    const config = readAdminConfig();
    const ip = String(req.body.ip || '').trim();

    config.ipBans = config.ipBans.filter(existing => existing !== ip);
    writeAdminConfig(config);

    res.json({
      ok: true,
      config,
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});

app.post('/admin/command', (req, res) => {
  try {
    const expectedSecret = process.env.ADMIN_SECRET;
    const providedSecret = req.headers['x-admin-secret'];

    if (!providedSecret || providedSecret !== expectedSecret) {
      throw new Error('Admin komutu için admin şifresi gerekli');
    }

    const command = String(req.body.command || '').trim();
    const match = command.match(/^set\s+(op|deop)\s+([a-zA-Z0-9_]{3,20})$/i);

    if (!match) {
      throw new Error('Bilinmeyen komut. Örnek: set op username veya set deop username');
    }

    const action = match[1].toLowerCase();
    const username = match[2];

    const user = setUserAdmin({
      username,
      isAdmin: action === 'op',
    });

    res.json({
      ok: true,
      message: action === 'op'
        ? `${user.username} admin yapıldı`
        : `${user.username} adminlikten çıkarıldı`,
      user,
    });
  } catch (error) {
    res.status(400).json({
      ok: false,
      error: error.message,
    });
  }
});


io.on('connection', socket => {
  console.log('Socket bağlandı:', socket.id);


  // ---------------------------------------------------------------------------
  // DEV-ONLY CHEAT / ADMIN DEBUG EVENTS
  // ---------------------------------------------------------------------------
  socket.on('cheat:auth', ({ password, gameId, roomCode }, callback) => {
    try {
      if (!OKEY_CHEAT_ENABLED) {
        callback?.({ ok: false, error: 'CHEAT_DISABLED' });
        return;
      }

      if (password !== OKEY_CHEAT_PASSWORD) {
        callback?.({ ok: false, error: 'BAD_PASSWORD' });
        return;
      }

      const game = findGameForCheat(gameId || roomCode);

      if (!game) {
        callback?.({ ok: false, error: 'GAME_NOT_FOUND' });
        return;
      }

      socket.data.okeyCheatAdmin = true;
      socket.data.okeyCheatGameId = game.gameId;
      socket.join(game.gameId);

      emitCheatUpdate(socket, game, callback, {
        message: 'Cheat admin aktif',
      });
    } catch (error) {
      callback?.({ ok: false, error: error.message });
    }
  });

  socket.on('cheat:getSnapshot', ({ gameId, roomCode } = {}, callback) => {
    try {
      const game = requireCheatAdminGame(socket, gameId || roomCode, callback);
      if (!game) return;

      emitCheatUpdate(socket, game, callback);
    } catch (error) {
      callback?.({ ok: false, error: error.message });
    }
  });

  socket.on('cheat:drawTiles', ({ gameId, roomCode, playerId, count = 1 } = {}, callback) => {
    try {
      const game = requireCheatAdminGame(socket, gameId || roomCode, callback);
      if (!game) return;

      const player = findCheatPlayer(game, playerId);
      const hand = getPlayerHand(player);
      const deckArray = getDeckArray(game);

      if (!player || !hand) throw new Error('Oyuncu veya ıstaka bulunamadı');
      if (!deckArray) throw new Error('Deste array alanı bulunamadı');

      const drawCount = Math.max(1, Math.min(Number(count) || 1, 100));
      const drawn = [];

      for (let i = 0; i < drawCount; i++) {
        const tile = deckArray.shift();
        if (!tile) break;
        hand.push(tile);
        drawn.push(tileToPlain(tile));
      }

      emitGameAfterCheat(game);
      emitCheatUpdate(socket, game, callback, { drawn });
    } catch (error) {
      callback?.({ ok: false, error: error.message });
    }
  });

  socket.on('cheat:spawnTile', ({ gameId, roomCode, playerId, color, number, value, type, isFakeOkey, isOkey } = {}, callback) => {
    try {
      const game = requireCheatAdminGame(socket, gameId || roomCode, callback);
      if (!game) return;

      const player = findCheatPlayer(game, playerId);
      const hand = getPlayerHand(player);

      if (!player || !hand) throw new Error('Oyuncu veya ıstaka bulunamadı');

      const tile = createCheatTile({ color, number, value, type, isFakeOkey, isOkey });
      hand.push(tile);

      emitGameAfterCheat(game);
      emitCheatUpdate(socket, game, callback, { spawned: tileToPlain(tile) });
    } catch (error) {
      callback?.({ ok: false, error: error.message });
    }
  });

  socket.on('cheat:setNextDrawTile', ({ gameId, roomCode, color, number, value, type, isFakeOkey, isOkey } = {}, callback) => {
    try {
      const game = requireCheatAdminGame(socket, gameId || roomCode, callback);
      if (!game) return;

      const deckArray = getDeckArray(game);

      if (!deckArray) throw new Error('Deste array alanı bulunamadı');

      const tile = createCheatTile({ color, number, value, type, isFakeOkey, isOkey });
      deckArray.unshift(tile);

      emitGameAfterCheat(game);
      emitCheatUpdate(socket, game, callback, { nextTile: tileToPlain(tile) });
    } catch (error) {
      callback?.({ ok: false, error: error.message });
    }
  });

  socket.on('cheat:removeTile', ({ gameId, roomCode, playerId, tileId } = {}, callback) => {
    try {
      const game = requireCheatAdminGame(socket, gameId || roomCode, callback);
      if (!game) return;

      const player = findCheatPlayer(game, playerId);
      const hand = getPlayerHand(player);

      if (!player || !hand) throw new Error('Oyuncu veya ıstaka bulunamadı');

      const index = hand.findIndex(tile => tile.id === tileId);
      if (index === -1) throw new Error('Taş bulunamadı');

      const [removed] = hand.splice(index, 1);

      emitGameAfterCheat(game);
      emitCheatUpdate(socket, game, callback, { removed: tileToPlain(removed) });
    } catch (error) {
      callback?.({ ok: false, error: error.message });
    }
  });

  socket.on('cheat:moveTile', ({ gameId, roomCode, fromPlayerId, toPlayerId, tileId } = {}, callback) => {
    try {
      const game = requireCheatAdminGame(socket, gameId || roomCode, callback);
      if (!game) return;

      const fromPlayer = findCheatPlayer(game, fromPlayerId);
      const toPlayer = findCheatPlayer(game, toPlayerId);
      const fromHand = getPlayerHand(fromPlayer);
      const toHand = getPlayerHand(toPlayer);

      if (!fromPlayer || !toPlayer || !fromHand || !toHand) {
        throw new Error('Oyuncu veya ıstaka bulunamadı');
      }

      const index = fromHand.findIndex(tile => tile.id === tileId);
      if (index === -1) throw new Error('Taş bulunamadı');

      const [tile] = fromHand.splice(index, 1);
      toHand.push(tile);

      emitGameAfterCheat(game);
      emitCheatUpdate(socket, game, callback, { moved: tileToPlain(tile) });
    } catch (error) {
      callback?.({ ok: false, error: error.message });
    }
  });

  socket.on('cheat:setTurn', ({ gameId, roomCode, playerId } = {}, callback) => {
    try {
      const game = requireCheatAdminGame(socket, gameId || roomCode, callback);
      if (!game) return;

      const index = game.players.findIndex(player => player.id === playerId);
      if (index === -1) throw new Error('Oyuncu bulunamadı');

      game.currentTurnIdx = index;

      emitGameAfterCheat(game);
      emitCheatUpdate(socket, game, callback);
    } catch (error) {
      callback?.({ ok: false, error: error.message });
    }
  });

  socket.on('cheat:setHasDrawn', ({ gameId, roomCode, playerId, hasDrawn = true } = {}, callback) => {
    try {
      const game = requireCheatAdminGame(socket, gameId || roomCode, callback);
      if (!game) return;

      const player = findCheatPlayer(game, playerId);
      if (!player) throw new Error('Oyuncu bulunamadı');

      player.hasDrawn = Boolean(hasDrawn);

      emitGameAfterCheat(game);
      emitCheatUpdate(socket, game, callback);
    } catch (error) {
      callback?.({ ok: false, error: error.message });
    }
  });

  socket.on('cheat:forceFinish', ({ gameId, roomCode, winnerPlayerId } = {}, callback) => {
    try {
      const game = requireCheatAdminGame(socket, gameId || roomCode, callback);
      if (!game) return;

      const winner = findCheatPlayer(game, winnerPlayerId);
      if (!winner) throw new Error('Kazanan oyuncu bulunamadı');

      game.state = 'finished';
      game.winner = winner;
      game.winnerId = winner.id;
      game.winnerName = winner.name;

      emitStateToHumanPlayers(game);
      emitRoomsList();

      io.to(game.gameId).emit('game:finished', {
        winnerId: winner.id,
        winnerName: winner.name,
        debugForced: true,
      });

      emitCheatUpdate(socket, game, callback, {
        winnerId: winner.id,
        winnerName: winner.name,
      });
    } catch (error) {
      callback?.({ ok: false, error: error.message });
    }
  });

  socket.on('cheat:clearHand', ({ gameId, roomCode, playerId } = {}, callback) => {
    try {
      const game = requireCheatAdminGame(socket, gameId || roomCode, callback);
      if (!game) return;

      const player = findCheatPlayer(game, playerId);
      const hand = getPlayerHand(player);

      if (!player || !hand) throw new Error('Oyuncu veya ıstaka bulunamadı');

      hand.splice(0, hand.length);

      emitGameAfterCheat(game);
      emitCheatUpdate(socket, game, callback);
    } catch (error) {
      callback?.({ ok: false, error: error.message });
    }
  });

  socket.on('auth:hello', (_payload, callback) => {
  try {
    const user = getUserFromSocket(socket);

    if (!user) {
      callback?.({
        ok: false,
        error: 'Giriş yapılmamış',
      });

      return;
    }

    let session = sessions.get(user.id);

    if (!session) {
      session = {
        userId: user.id,
        username: user.username,
        name: user.displayName,
        profileImage: user.profileImage || '',
        socketId: socket.id,
        connected: true,
        activeGameId: null,
        createdAt: Date.now(),
        lastSeenAt: Date.now(),
      };

      sessions.set(user.id, session);
    } else {
      session.username = user.username;
      session.name = user.displayName;
      session.profileImage = user.profileImage || '';
      session.socketId = socket.id;
      session.connected = true;
      session.lastSeenAt = Date.now();
    }

    socketUserMap.set(socket.id, user.id);

    // ÖNEMLİ:
    // Eski session yüzünden oyuncu adı Eren kalmasın diye
    // aktif oyundaki player adını da gerçek hesap adıyla güncelliyoruz.
    if (session.activeGameId && games.has(session.activeGameId)) {
      const activeGame = games.get(session.activeGameId);
      const activePlayer = activeGame.players.find(player => player.id === user.id);

      if (activePlayer && !activePlayer.isAI) {
        activePlayer.name = user.displayName;
        activePlayer.username = user.username;
      }
    }

    let activeState = null;
    let activeGameId = session.activeGameId;

    if (!activeGameId || !games.has(activeGameId)) {
      const restoredGame = [...games.values()].find(game => {
        return game.players.some(player => player.id === user.id);
      });

      if (restoredGame) {
        activeGameId = restoredGame.gameId;
        session.activeGameId = activeGameId;
      }
    }

    if (activeGameId && games.has(activeGameId)) {
      const game = games.get(activeGameId);

      socket.join(activeGameId);
      clearDisconnectTimer(activeGameId);

      const activePlayer = game.players.find(player => player.id === user.id);

      if (activePlayer && !activePlayer.isAI) {
        activePlayer.name = user.displayName;
      }

      activeState = decorateStateForUser(game, user.id);
      emitStateToHumanPlayers(game);
    } else {
      session.activeGameId = null;
      activeGameId = null;
    }

    callback?.({
      ok: true,
      userId: user.id,
      name: user.displayName,
      activeGameId,
      state: activeState,
      rooms: getPublicRoomList(),
    });

    emitRoomsList();
  } catch (error) {
    callback?.({
      ok: false,
      error: error.message,
    });
  }
});

  socket.on('game:listRooms', (_payload, callback) => {
    callback?.({
      ok: true,
      rooms: getPublicRoomList(),
    });
  });

  socket.on('game:create', ({ mode, turnDurationMs = 0 }, callback) => {
    try {
      const session = getSessionBySocket(socket);

      if (session.activeGameId && games.has(session.activeGameId)) {
        throw new Error('Zaten aktif bir oyundasın');
      }

      const config = readAdminConfig();
      const requestedMode = mode || GAME_MODES.CLASSIC;
      const modeConfig = config.modes?.[requestedMode];

      const modeStatus = normalizeModeStatus(modeConfig);

      if (modeStatus === 'hidden' || modeStatus === 'closed') {
        throw new Error(modeConfig?.note || 'Bu oyun modu şu anda kapalı');
      }

      const gameId = createGameId();

      const game = new Game({
        gameId,
        mode: requestedMode,
      });

      game.roomCode = createRoomCode();
      game.hostId = session.userId;
      game.setTurnDuration(turnDurationMs);

      game.addPlayer({
        id: session.userId,
        username: session.username || '',
        name: session.name || 'Oyuncu',
        isAI: false,
      });

      games.set(gameId, game);

      session.activeGameId = gameId;
      socket.join(gameId);

      callback?.({
        ok: true,
        gameId,
        roomCode: game.roomCode,
        playerId: session.userId,
        state: decorateStateForUser(game, session.userId),
      });

      emitRoomsList();
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });

  socket.on('game:joinByCode', ({ roomCode }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = findGameByRoomCode(roomCode);

      if (!game) {
        throw new Error('Oda bulunamadı');
      }

      if (game.state !== 'waiting') {
        throw new Error('Bu oda başlamış, katılamazsın');
      }

      if (session.activeGameId && session.activeGameId !== game.gameId && games.has(session.activeGameId)) {
        throw new Error('Önce mevcut oyundan çıkmalısın');
      }

      const alreadyInGame = game.players.some(player => player.id === session.userId);

      if (!alreadyInGame) {
        game.addPlayer({
          id: session.userId,
          username: session.username || '',
          name: session.name || 'Oyuncu',
          isAI: false,
        });
      }

      session.activeGameId = game.gameId;
      socket.join(game.gameId);

      clearDisconnectTimer(game.gameId);
      emitStateToHumanPlayers(game);

      callback?.({
        ok: true,
        gameId: game.gameId,
        roomCode: game.roomCode,
        playerId: session.userId,
        state: decorateStateForUser(game, session.userId),
      });

      emitRoomsList();
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });

  socket.on('game:join', ({ gameId }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      if (game.state !== 'waiting') {
        throw new Error('Bu oda başlamış, katılamazsın');
      }

      if (session.activeGameId && session.activeGameId !== gameId && games.has(session.activeGameId)) {
        throw new Error('Önce mevcut oyundan çıkmalısın');
      }

      const alreadyInGame = game.players.some(player => player.id === session.userId);

      if (!alreadyInGame) {
        game.addPlayer({
          id: session.userId,
          username: session.username || '',
          name: session.name || 'Oyuncu',
          isAI: false,
        });
      }

      session.activeGameId = gameId;
      socket.join(gameId);

      clearDisconnectTimer(gameId);
      emitStateToHumanPlayers(game);

      callback?.({
        ok: true,
        gameId,
        roomCode: game.roomCode,
        playerId: session.userId,
        state: decorateStateForUser(game, session.userId),
      });

      emitRoomsList();
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });

  socket.on('game:addAI', ({ gameId }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      if (session.activeGameId !== gameId) {
        throw new Error('Bu oyunda değilsin');
      }

      requireHost(game, session.userId);

      const aiName = getRandomAIName(game);

      const ai = game.addPlayer({
        id: `ai-${gameId}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        name: aiName,
        isAI: true,
      });

      emitStateToHumanPlayers(game);

      callback?.({
        ok: true,
        ai: {
          id: ai.id,
          name: ai.name,
          isAI: ai.isAI,
        },
        state: decorateStateForUser(game, session.userId),
      });

      emitRoomsList();
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });

  socket.on('game:kickPlayer', ({ gameId, targetPlayerId }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      requireHost(game, session.userId);

      if (targetPlayerId === session.userId) {
        throw new Error('Kendini atamazsın');
      }

      const result = removePlayerFromGame(game, targetPlayerId, {
  notifyKicked: true,
  replaceWithAI: true,
});

const removed = result?.removedPlayer;

      if (!removed) {
        throw new Error('Oyuncu bulunamadı');
      }

      maybeCloseRoomIfNoHumans(gameId);

      if (games.has(gameId)) {
  emitStateToHumanPlayers(game);
  processAITurnsWithDelay(game);
}

      callback?.({
  ok: true,
  removedPlayerId: targetPlayerId,
  replacementAI: result?.replacementAI
    ? {
        id: result.replacementAI.id,
        name: result.replacementAI.name,
        isAI: true,
      }
    : null,
  state: games.has(gameId) ? decorateStateForUser(game, session.userId) : null,
});

if (games.has(gameId)) {
  emitStateToHumanPlayers(game);
  processAITurnsWithDelay(game);
}

      emitRoomsList();
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });

  socket.on('game:transferHost', ({ gameId, targetPlayerId }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      requireHost(game, session.userId);

      const targetPlayer = game.players.find(player => player.id === targetPlayerId);

      if (!targetPlayer) {
        throw new Error('Oyuncu bulunamadı');
      }

      if (targetPlayer.isAI) {
        throw new Error('AI oyuncuya lobi yöneticiliği verilemez');
      }

      game.hostId = targetPlayer.id;

      emitStateToHumanPlayers(game);

      callback?.({
        ok: true,
        hostId: game.hostId,
        state: decorateStateForUser(game, session.userId),
      });

      emitRoomsList();
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });

  socket.on('game:setTurnDuration', ({ gameId, turnDurationMs = 0 }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      if (session.activeGameId !== gameId) {
        throw new Error('Bu oyunda değilsin');
      }

      requireHost(game, session.userId);

      if (game.state !== 'waiting') {
        throw new Error('Süre yalnızca oyun başlamadan değiştirilebilir');
      }

      game.setTurnDuration(turnDurationMs);

      emitStateToHumanPlayers(game);
      emitRoomsList();

      callback?.({
        ok: true,
        state: decorateStateForUser(game, session.userId),
      });
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });

  socket.on('game:setAfk', ({ gameId, afk }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      if (session.activeGameId !== gameId) {
        throw new Error('Bu oyunda değilsin');
      }

      const player = game.players.find(item => item.id === session.userId);

      if (!player) {
        throw new Error('Oyuncu bulunamadı');
      }

      player.isAI = Boolean(afk);
      player.isAFKAI = Boolean(afk);
      player.username = session.username || player.username || '';
      player.name = session.name || player.name;

      emitStateToHumanPlayers(game);
      emitRoomsList();
      processAITurnsWithDelay(game);

      callback?.({
        ok: true,
        afk: player.isAFKAI,
        state: decorateStateForUser(game, session.userId),
      });
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });

  socket.on('game:requestJoinAI', ({ gameId, targetAiId }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      if (session.activeGameId && session.activeGameId !== gameId && games.has(session.activeGameId)) {
        throw new Error('Önce mevcut oyundan çıkmalısın');
      }

      const aiPlayer = game.players.find(player => player.id === targetAiId && player.isAI);

      if (!aiPlayer) {
        throw new Error('Seçilen AI bulunamadı');
      }

      if (game.players.some(player => player.id === session.userId)) {
        throw new Error('Zaten bu oyundasın');
      }

      const existing = (game.joinRequests || []).find(request => {
        return request.status === 'pending' && request.userId === session.userId;
      });

      if (existing) {
        existing.targetAiId = targetAiId;
        existing.updatedAt = Date.now();
      } else {
        game.joinRequests = game.joinRequests || [];
        game.joinRequests.push({
          id: `join-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          userId: session.userId,
          username: session.username || '',
          name: session.name || 'Oyuncu',
          profileImage: session.profileImage || '',
          targetAiId,
          status: 'pending',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      }

      emitStateToHumanPlayers(game);

      callback?.({
        ok: true,
        message: 'Katılma isteği gönderildi',
      });
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });

  socket.on('game:respondJoinAI', ({ gameId, requestId, accept }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      requireHost(game, session.userId);

      const request = (game.joinRequests || []).find(item => item.id === requestId && item.status === 'pending');

      if (!request) {
        throw new Error('Katılma isteği bulunamadı');
      }

      request.status = accept ? 'accepted' : 'rejected';
      request.updatedAt = Date.now();

      if (accept) {
        const aiIndex = game.players.findIndex(player => player.id === request.targetAiId && player.isAI);

        if (aiIndex === -1) {
          throw new Error('AI artık masada değil');
        }

        const aiPlayer = game.players[aiIndex];
        const requesterSession = sessions.get(request.userId);

        game.players[aiIndex] = new Player({
          id: request.userId,
          username: request.username || '',
          name: request.name || 'Oyuncu',
          isAI: false,
        });
        game.players[aiIndex].hand = aiPlayer.hand || [];
        game.players[aiIndex].hasDrawn = aiPlayer.hasDrawn;
        game.players[aiIndex].memory = null;

        if (game.discardHistoryByPlayer) {
          const history = game.discardHistoryByPlayer.get(aiPlayer.id) || [];
          game.discardHistoryByPlayer.delete(aiPlayer.id);
          game.discardHistoryByPlayer.set(request.userId, history);
        }

        if (requesterSession) {
          requesterSession.activeGameId = gameId;
          if (requesterSession.socketId) {
            io.sockets.sockets.get(requesterSession.socketId)?.join(gameId);
            io.to(requesterSession.socketId).emit('game:state', decorateStateForUser(game, request.userId));
          }
        }
      }

      emitStateToHumanPlayers(game);
      emitRoomsList();

      callback?.({
        ok: true,
        state: decorateStateForUser(game, session.userId),
      });
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });

  socket.on('game:start', ({ gameId }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      if (session.activeGameId !== gameId) {
        throw new Error('Bu oyunda değilsin');
      }

      requireHost(game, session.userId);

      if (game.state === 'playing') {
        callback?.({
          ok: true,
          alreadyStarted: true,
          state: decorateStateForUser(game, session.userId),
        });
        return;
      }

      game.start();
      emitStateToHumanPlayers(game);

      callback?.({
        ok: true,
        alreadyStarted: false,
        state: decorateStateForUser(game, session.userId),
      });

      emitRoomsList();
      processAITurnsWithDelay(game);
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });

  socket.on('game:drawPile', ({ gameId }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      const tile = game.drawFromPile(session.userId);

      emitStateToHumanPlayers(game);

      if (game.state === 'finished') {
        emitRoomsList();
      }

      callback?.({
        ok: true,
        tile: safeTileJSON(tile),
        ended: game.state === 'finished',
        state: decorateStateForUser(game, session.userId),
      });
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });

  socket.on('game:drawDiscard', ({ gameId, slots = [] }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      const tile = game.drawFromDiscard(session.userId, rackAnalyzer, slots);

      callback?.({
        ok: true,
        tile: safeTileJSON(tile),
      });

      emitStateToHumanPlayers(game);
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });

  socket.on('game:discard', ({ gameId, tileId }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      const tile = game.discardTile(session.userId, tileId);

      emitStateToHumanPlayers(game);

      callback?.({
        ok: true,
        discarded: safeTileJSON(tile),
      });

      processAITurnsWithDelay(game);
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });

  socket.on('game:analyzeRack', ({ gameId, slots }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      const player = game.players.find(p => p.id === session.userId);

      if (!player) {
        throw new Error('Oyuncu bulunamadı');
      }

      const analysis = rackAnalyzer.analyze({
        slots,
        hand: player.hand,
        mode: game.mode,
        okeyTile: game.deck.okeyTile,
      });

      callback?.({
        ok: true,
        analysis,
      });
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });
    

  socket.on('game:finishClassic', ({ gameId, slots }, callback) => {
  try {
    const session = getSessionBySocket(socket);
    const game = games.get(gameId);

    if (!game) {
      throw new Error('Oyun bulunamadı');
    }

    if (session.activeGameId !== gameId) {
      throw new Error('Bu oyunda değilsin');
    }

    const result = game.finishClassicWithRack(
      session.userId,
      slots,
      rackAnalyzer
    );

    emitStateToHumanPlayers(game);
    emitRoomsList();

    callback?.({
      ok: true,
      winnerId: result.winner.id,
      winnerName: result.winner.name,
      finishType: result.finishType,
      discardTileId: result.discardTileId,
      analysis: result.analysis,
      state: decorateStateForUser(game, session.userId),
    });
  } catch (error) {
    callback?.({
      ok: false,
      error: error.message,
    });
  }
}); 

  socket.on('game:finishClassicWithDiscard', ({ gameId, tileId, slots }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      if (session.activeGameId !== gameId) {
        throw new Error('Bu oyunda değilsin');
      }

      const result = game.finishClassicWithDiscard(
        session.userId,
        tileId,
        slots,
        rackAnalyzer
      );

      emitStateToHumanPlayers(game);
      emitRoomsList();

      callback?.({
        ok: true,
        winnerId: result.winner.id,
        winnerName: result.winner.name,
        finishType: result.finishType,
        discardTileId: result.discardTileId,
        discarded: safeTileJSON(result.discardedTile),
        analysis: result.analysis,
        state: decorateStateForUser(game, session.userId),
      });
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });


  socket.on('game:open101', ({ gameId, slots }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      if (session.activeGameId !== gameId) {
        throw new Error('Bu oyunda değilsin');
      }

      const result = game.open101WithRack(session.userId, slots, rackAnalyzer);

      emitStateToHumanPlayers(game);
      emitRoomsList();

      callback?.({
        ok: true,
        result,
        state: decorateStateForUser(game, session.userId),
      });
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });

  socket.on('game:openPairs', ({ gameId, slots }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      if (session.activeGameId !== gameId) {
        throw new Error('Bu oyunda değilsin');
      }

      const result = game.openPairsWithRack(session.userId, slots, rackAnalyzer);

      emitStateToHumanPlayers(game);
      emitRoomsList();

      callback?.({
        ok: true,
        result,
        state: decorateStateForUser(game, session.userId),
      });
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });

  socket.on('game:finish101FromHand', ({ gameId, slots }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadÄ±');
      }

      if (session.activeGameId !== gameId) {
        throw new Error('Bu oyunda deÄŸilsin');
      }

      const result = game.finish101FromHand(session.userId, slots, rackAnalyzer);

      emitStateToHumanPlayers(game);
      emitRoomsList();

      callback?.({
        ok: true,
        result,
        state: decorateStateForUser(game, session.userId),
      });
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });

  socket.on('game:addToOpenedMeld', ({ gameId, targetPlayerId, meldIndex, tileId }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      if (session.activeGameId !== gameId) {
        throw new Error('Bu oyunda değilsin');
      }

      const result = game.addTileToOpenedMeld(
        session.userId,
        { targetPlayerId, meldIndex, tileId },
        rackAnalyzer
      );

      emitStateToHumanPlayers(game);
      emitRoomsList();

      callback?.({
        ok: true,
        result,
        state: decorateStateForUser(game, session.userId),
      });
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });


  socket.on('game:requestRematch', ({ gameId }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      const rematch = game.requestRematch(session.userId);

      if (rematch.allHumansReady) {
        game.startNewRound();
        emitStateToHumanPlayers(game);

        callback?.({
          ok: true,
          started: true,
          state: decorateStateForUser(game, session.userId),
        });

        emitRoomsList();
        processAITurnsWithDelay(game);
        return;
      }

      emitStateToHumanPlayers(game);

      callback?.({
        ok: true,
        started: false,
        rematch,
        state: decorateStateForUser(game, session.userId),
      });

      emitRoomsList();
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });


  socket.on('game:chatSend', ({ gameId, message }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        throw new Error('Oyun bulunamadı');
      }

      if (session.activeGameId !== gameId) {
        throw new Error('Bu oyunda değilsin');
      }

      const player = game.players.find(p => p.id === session.userId);

      if (!player) {
        throw new Error('Oyuncu bulunamadı');
      }

      const chatMessage = game.addChatMessage({
        playerId: session.userId,
        playerName: player.name || session.name || 'Oyuncu',
        profileImage: player.isAI ? '' : (session.profileImage || ''),
        isHost: game.hostId === player.id,
        isAI: Boolean(player.isAI),
        message,
      });

      emitStateToHumanPlayers(game);

      callback?.({
        ok: true,
        message: chatMessage,
        state: decorateStateForUser(game, session.userId),
      });
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });


  socket.on('game:leave', ({ gameId }, callback) => {
    try {
      const session = getSessionBySocket(socket);
      const game = games.get(gameId);

      if (!game) {
        session.activeGameId = null;

        callback?.({
          ok: true,
          closed: true,
        });

        emitRoomsList();
        return;
      }

      const result = removePlayerFromGame(game, session.userId, {
  notifyKicked: false,
  replaceWithAI: true,
});

      session.activeGameId = null;
      socket.leave(gameId);

      callback?.({
        ok: true,
        closed: false,
      });

      maybeCloseRoomIfNoHumans(gameId);

      if (games.has(gameId) && result?.replacementAI) {
  processAITurnsWithDelay(game);
  emitStateToHumanPlayers(game);
}

      emitRoomsList();
    } catch (error) {
      callback?.({
        ok: false,
        error: error.message,
      });
    }
  });

  socket.on('disconnect', () => {
    const userId = socketUserMap.get(socket.id);

    socketUserMap.delete(socket.id);

    if (!userId) {
      console.log('Socket ayrıldı:', socket.id);
      return;
    }

    const session = sessions.get(userId);

    if (!session) {
      console.log('Socket ayrıldı:', socket.id);
      return;
    }

    session.connected = false;
    session.socketId = null;
    session.lastSeenAt = Date.now();

    const activeGameId = session.activeGameId;

    if (activeGameId && games.has(activeGameId)) {
      scheduleRoomCloseAfterDisconnect(activeGameId);
      emitStateToHumanPlayers(games.get(activeGameId));
    }

    emitRoomsList();

    console.log('Socket ayrıldı:', socket.id, 'user:', userId);
  });
});

loadActiveGames();
for (const game of games.values()) {
  scheduleTurnTimer(game);
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Okey server çalışıyor: http://0.0.0.0:${PORT}`);
});
