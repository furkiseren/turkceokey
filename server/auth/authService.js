// PATCH_ID: ADMIN_PHASE1_AND_RACK_STATS
// server/auth/authService.js

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db } = require('../db/database');

const SESSION_COOKIE_NAME = 'okey_session';
const SESSION_DURATION_MS = 1000 * 60 * 60 * 24 * 30; // 30 gün

function createId(prefix) {
  return `${prefix}-${crypto.randomBytes(16).toString('hex')}`;
}

function createSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

function normalizeUsername(username) {
  return String(username || '').trim().toLowerCase();
}

function normalizeDisplayName(displayName, username) {
  const finalName = String(displayName || username || '').trim();
  return finalName || 'Oyuncu';
}

function validateUsername(username) {
  if (!username || username.length < 3 || username.length > 20) {
    throw new Error('Kullanıcı adı 3-20 karakter olmalı');
  }

  if (!/^[a-zA-Z0-9_]+$/.test(username)) {
    throw new Error('Kullanıcı adı sadece harf, sayı ve alt çizgi içerebilir');
  }
}

function validatePassword(password) {
  if (!password || password.length < 6) {
    throw new Error('Şifre en az 6 karakter olmalı');
  }

  if (password.length > 72) {
    throw new Error('Şifre çok uzun');
  }
}

function publicUser(user) {
  if (!user) return null;

  return {
    id: user.id,
    username: user.username,
    displayName: user.display_name,
    profileImage: user.profile_image || '',
    points: Number(user.points || 0),
    isAdmin: Boolean(user.is_admin),
    isBanned: Boolean(user.is_banned),
    banReason: user.ban_reason || '',
  };
}

function registerUser({ username, password, displayName }) {
  const normalizedUsername = normalizeUsername(username);
  const finalDisplayName = normalizeDisplayName(displayName, normalizedUsername);

  validateUsername(normalizedUsername);
  validatePassword(password);

  const existingUser = db
    .prepare('SELECT id FROM users WHERE username = ?')
    .get(normalizedUsername);

  if (existingUser) {
    throw new Error('Bu kullanıcı adı zaten alınmış');
  }

  const now = Date.now();
  const userId = createId('user');
  const passwordHash = bcrypt.hashSync(password, 12);

  db.prepare(`
    INSERT INTO users (
      id,
      username,
      display_name,
      profile_image,
      password_hash,
      created_at,
      updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    userId,
    normalizedUsername,
    finalDisplayName,
    '',
    passwordHash,
    now,
    now
  );

  const user = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(userId);

  return publicUser(user);
}

function verifyLogin({ username, password }) {
  const normalizedUsername = normalizeUsername(username);

  const user = db
    .prepare('SELECT * FROM users WHERE username = ?')
    .get(normalizedUsername);

  if (!user) {
    throw new Error('Kullanıcı adı veya şifre hatalı');
  }

  const ok = bcrypt.compareSync(password || '', user.password_hash);

  if (!ok) {
    throw new Error('Kullanıcı adı veya şifre hatalı');
  }

  if (user.is_banned) {
    throw new Error(user.ban_reason ? `Hesabın banlı: ${user.ban_reason}` : 'Hesabın banlı');
  }

  return publicUser(user);
}

function changeUserPassword({ userId, currentPassword, newPassword }) {
  validatePassword(newPassword);

  const user = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(userId);

  if (!user) {
    throw new Error('Kullanıcı bulunamadı');
  }

  const ok = bcrypt.compareSync(currentPassword || '', user.password_hash);

  if (!ok) {
    throw new Error('Mevcut şifre hatalı');
  }

  const now = Date.now();
  const newHash = bcrypt.hashSync(newPassword, 12);

  db.prepare(`
    UPDATE users
    SET password_hash = ?, updated_at = ?
    WHERE id = ?
  `).run(newHash, now, userId);

  // Güvenlik için eski sessionları temizle.
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);

  return true;
}

function adminResetUserPassword({ username, newPassword }) {
  const normalizedUsername = normalizeUsername(username);
  validatePassword(newPassword);

  const user = db
    .prepare('SELECT * FROM users WHERE username = ?')
    .get(normalizedUsername);

  if (!user) {
    throw new Error('Kullanıcı bulunamadı');
  }

  const now = Date.now();
  const newHash = bcrypt.hashSync(newPassword, 12);

  db.prepare(`
    UPDATE users
    SET password_hash = ?, updated_at = ?
    WHERE id = ?
  `).run(newHash, now, user.id);

  // Eski oturumları kapat.
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);

  return publicUser({
    ...user,
    password_hash: newHash,
    updated_at: now,
  });
}


function validateProfileImage(profileImage) {
  const value = String(profileImage || '').trim();

  if (!value) return '';

  if (value.length > 500) {
    throw new Error('Profil fotoğrafı URL çok uzun');
  }

  if (!/^https?:\/\//i.test(value) && !value.startsWith('/uploads/profile/')) {
    throw new Error('Profil fotoğrafı için http/https URL veya yüklenen dosya kullan');
  }

  return value;
}

function updateUserProfile({ userId, displayName, profileImage }) {
  const user = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(userId);

  if (!user) {
    throw new Error('Kullanıcı bulunamadı');
  }

  const finalDisplayName = normalizeDisplayName(displayName, user.username);

  if (finalDisplayName.length > 24) {
    throw new Error('Görünen ad en fazla 24 karakter olmalı');
  }

  const finalProfileImage = validateProfileImage(profileImage);
  const now = Date.now();

  db.prepare(`
    UPDATE users
    SET display_name = ?, profile_image = ?, updated_at = ?
    WHERE id = ?
  `).run(finalDisplayName, finalProfileImage, now, userId);

  const updatedUser = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(userId);

  return publicUser(updatedUser);
}


function createSession(userId) {
  const token = createSessionToken();
  const now = Date.now();
  const expiresAt = now + SESSION_DURATION_MS;

  db.prepare(`
    INSERT INTO sessions (
      token,
      user_id,
      created_at,
      expires_at
    )
    VALUES (?, ?, ?, ?)
  `).run(token, userId, now, expiresAt);

  return {
    token,
    expiresAt,
  };
}

function deleteSession(token) {
  if (!token) return;

  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

function cleanupExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
}

function getUserBySessionToken(token) {
  if (!token) return null;

  cleanupExpiredSessions();

  const row = db.prepare(`
    SELECT 
      users.id,
      users.username,
      users.display_name,
      users.profile_image,
      users.points,
      sessions.expires_at
    FROM sessions
    INNER JOIN users ON users.id = sessions.user_id
    WHERE sessions.token = ?
  `).get(token);

  if (!row) return null;

  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    profileImage: row.profile_image || '',
    points: Number(row.points || 0),
    expiresAt: row.expires_at,
  };
}

function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: false,
    path: '/',
    maxAge: SESSION_DURATION_MS,
  });
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: false,
    path: '/',
  });
}

function getCookieFromSocket(socket, cookieName) {
  const rawCookie = socket.handshake.headers.cookie || '';

  const cookies = Object.fromEntries(
    rawCookie
      .split(';')
      .map(part => part.trim())
      .filter(Boolean)
      .map(part => {
        const index = part.indexOf('=');

        if (index === -1) {
          return [part, ''];
        }

        const key = part.slice(0, index);
        const value = decodeURIComponent(part.slice(index + 1));

        return [key, value];
      })
  );

  return cookies[cookieName] || null;
}

function getUserFromSocket(socket) {
  const token = getCookieFromSocket(socket, SESSION_COOKIE_NAME);
  return getUserBySessionToken(token);
}


function requireAdminUser(userId) {
  const user = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(userId);

  if (!user || !user.is_admin) {
    throw new Error('Admin yetkisi gerekli');
  }

  return user;
}

function listUsersForAdmin() {
  return db
    .prepare(`
      SELECT id, username, display_name, profile_image, points, is_admin, is_banned, ban_reason, created_at, updated_at
      FROM users
      ORDER BY created_at DESC
    `)
    .all()
    .map(publicUser);
}

function createUserAsAdmin({ username, password, displayName, isAdmin = false }) {
  const user = registerUser({ username, password, displayName });

  if (isAdmin) {
    db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(user.id);
  }

  const created = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  return publicUser(created);
}

function updateUserAsAdmin({ userId, displayName, profileImage, isAdmin, isBanned, banReason }) {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);

  if (!user) {
    throw new Error('Kullanıcı bulunamadı');
  }

  const finalDisplayName = normalizeDisplayName(displayName ?? user.display_name, user.username);
  const finalProfileImage = profileImage === undefined ? user.profile_image || '' : validateProfileImage(profileImage);
  const adminValue = isAdmin === undefined ? Boolean(user.is_admin) : Boolean(isAdmin);
  const bannedValue = isBanned === undefined ? Boolean(user.is_banned) : Boolean(isBanned);
  const finalBanReason = banReason === undefined ? user.ban_reason || '' : String(banReason || '').slice(0, 240);

  db.prepare(`
    UPDATE users
    SET display_name = ?, profile_image = ?, is_admin = ?, is_banned = ?, ban_reason = ?, updated_at = ?
    WHERE id = ?
  `).run(
    finalDisplayName,
    finalProfileImage,
    adminValue ? 1 : 0,
    bannedValue ? 1 : 0,
    finalBanReason,
    Date.now(),
    userId
  );

  return publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(userId));
}

function setUserAdmin({ username, isAdmin }) {
  const normalizedUsername = normalizeUsername(username);
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(normalizedUsername);

  if (!user) {
    throw new Error('Kullanıcı bulunamadı');
  }

  db.prepare('UPDATE users SET is_admin = ?, updated_at = ? WHERE id = ?')
    .run(isAdmin ? 1 : 0, Date.now(), user.id);

  return publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id));
}

function recordFinishedGameStats(game) {
  if (!game || game.state !== 'finished') {
    return { recorded: 0 };
  }

  const humanPlayers = (game.players || []).filter(player => !player.isAI);

  if (humanPlayers.length === 0) {
    return { recorded: 0 };
  }

  const playedAt = Date.now();
  const firstMoveAt = Array.isArray(game.moveLog) && game.moveLog.length > 0
    ? Number(game.moveLog[0].at || playedAt)
    : playedAt;
  const durationMs = Math.max(0, playedAt - firstMoveAt);
  const winnerId = game.winner || null;

  const insert = db.prepare(`
    INSERT OR IGNORE INTO match_history (
      id,
      game_id,
      round_number,
      user_id,
      mode,
      won,
      points_delta,
      duration_ms,
      winner_id,
      winner_name,
      finish_reason,
      finish_discard,
      finish_rack,
      played_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const addPoints = db.prepare(`
    UPDATE users
    SET points = COALESCE(points, 0) + ?, updated_at = ?
    WHERE id = ?
  `);

  let recorded = 0;

  const transaction = db.transaction(() => {
    for (const player of humanPlayers) {
      const won = Boolean(winnerId && player.id === winnerId);
      const pointsDelta = won ? 10 : 2;
      const result = insert.run(
        createId('match'),
        game.gameId,
        game.roundNumber || 1,
        player.id,
        game.mode || 'classic',
        won ? 1 : 0,
        pointsDelta,
        durationMs,
        winnerId,
        game.winnerName || '',
        game.finishReason || '',
        JSON.stringify(game.lastFinishDiscard || null),
        JSON.stringify(game.lastFinishRack || null),
        playedAt
      );

      if (result.changes > 0) {
        addPoints.run(pointsDelta, playedAt, player.id);
        recorded += 1;
      }
    }
  });

  transaction();

  return { recorded };
}

function listMatchHistoryForUser(userId, limit = 20) {
  const parseMatchJson = (value, fallback = null) => {
    if (!value) return fallback;
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  };

  return db.prepare(`
    SELECT
      id,
      game_id,
      round_number,
      mode,
      won,
      points_delta,
      duration_ms,
      winner_id,
      winner_name,
      finish_reason,
      finish_discard,
      finish_rack,
      played_at
    FROM match_history
    WHERE user_id = ?
    ORDER BY played_at DESC
    LIMIT ?
  `).all(userId, Math.max(1, Math.min(Number(limit) || 20, 50))).map(row => ({
    id: row.id,
    gameId: row.game_id,
    roundNumber: row.round_number,
    mode: row.mode,
    won: Boolean(row.won),
    pointsDelta: row.points_delta,
    durationMs: row.duration_ms,
    winnerId: row.winner_id,
    winnerName: row.winner_name || '',
    finishReason: row.finish_reason || '',
    finishDiscard: parseMatchJson(row.finish_discard),
    finishRack: parseMatchJson(row.finish_rack),
    playedAt: row.played_at,
  }));
}

function getFriendshipBetween(userId, otherUserId) {
  if (!userId || !otherUserId || userId === otherUserId) return null;

  return db.prepare(`
    SELECT *
    FROM friendships
    WHERE (requester_id = ? AND addressee_id = ?)
       OR (requester_id = ? AND addressee_id = ?)
    LIMIT 1
  `).get(userId, otherUserId, otherUserId, userId) || null;
}

function publicProfileByUsername({ username, viewerId }) {
  const normalizedUsername = normalizeUsername(username);
  const user = db.prepare(`
    SELECT id, username, display_name, profile_image, points, created_at
    FROM users
    WHERE username = ?
  `).get(normalizedUsername);

  if (!user) {
    throw new Error('Profil bulunamadi');
  }

  const friendship = getFriendshipBetween(viewerId, user.id);
  const friendCounts = db.prepare(`
    SELECT
      SUM(CASE WHEN status = 'accepted' THEN 1 ELSE 0 END) AS friends,
      SUM(CASE WHEN status = 'pending' AND addressee_id = ? THEN 1 ELSE 0 END) AS incoming,
      SUM(CASE WHEN status = 'pending' AND requester_id = ? THEN 1 ELSE 0 END) AS outgoing
    FROM friendships
    WHERE requester_id = ? OR addressee_id = ?
  `).get(user.id, user.id, user.id, user.id);

  return {
    id: user.id,
    username: user.username,
    displayName: user.display_name,
    profileImage: user.profile_image || '',
    points: Number(user.points || 0),
    createdAt: user.created_at,
    isSelf: viewerId === user.id,
    friendship: friendship ? {
      id: friendship.id,
      status: friendship.status,
      requesterId: friendship.requester_id,
      addresseeId: friendship.addressee_id,
      isIncoming: friendship.status === 'pending' && friendship.addressee_id === viewerId,
      isOutgoing: friendship.status === 'pending' && friendship.requester_id === viewerId,
    } : null,
    counts: {
      friends: Number(friendCounts?.friends || 0),
      incoming: Number(friendCounts?.incoming || 0),
      outgoing: Number(friendCounts?.outgoing || 0),
    },
  };
}

function listMatchHistoryForUsername({ username, limit = 20 }) {
  const normalizedUsername = normalizeUsername(username);
  const user = db.prepare('SELECT id FROM users WHERE username = ?').get(normalizedUsername);

  if (!user) {
    throw new Error('Profil bulunamadi');
  }

  return listMatchHistoryForUser(user.id, limit);
}

function sendFriendRequest({ requesterId, username }) {
  const normalizedUsername = normalizeUsername(username);
  const addressee = db.prepare('SELECT id FROM users WHERE username = ?').get(normalizedUsername);

  if (!addressee) {
    throw new Error('Kullanici bulunamadi');
  }

  if (requesterId === addressee.id) {
    throw new Error('Kendine arkadas istegi gonderemezsin');
  }

  const existing = getFriendshipBetween(requesterId, addressee.id);

  if (existing?.status === 'accepted') {
    throw new Error('Zaten arkadassiniz');
  }

  const now = Date.now();

  if (existing) {
    if (existing.requester_id === addressee.id && existing.addressee_id === requesterId) {
      db.prepare(`
        UPDATE friendships
        SET status = 'accepted', updated_at = ?
        WHERE id = ?
      `).run(now, existing.id);

      return { status: 'accepted' };
    }

    return { status: existing.status };
  }

  db.prepare(`
    INSERT INTO friendships (id, requester_id, addressee_id, status, created_at, updated_at)
    VALUES (?, ?, ?, 'pending', ?, ?)
  `).run(createId('friend'), requesterId, addressee.id, now, now);

  return { status: 'pending' };
}

function respondFriendRequest({ userId, requestId, action }) {
  const request = db.prepare('SELECT * FROM friendships WHERE id = ?').get(requestId);

  if (!request || request.addressee_id !== userId || request.status !== 'pending') {
    throw new Error('Arkadas istegi bulunamadi');
  }

  const now = Date.now();

  if (action === 'accept') {
    db.prepare(`
      UPDATE friendships
      SET status = 'accepted', updated_at = ?
      WHERE id = ?
    `).run(now, requestId);

    return { status: 'accepted' };
  }

  if (action === 'reject') {
    db.prepare('DELETE FROM friendships WHERE id = ?').run(requestId);
    return { status: 'rejected' };
  }

  throw new Error('Gecersiz arkadas istegi islemi');
}

function listFriendsForUser(userId) {
  const rows = db.prepare(`
    SELECT
      friendships.id,
      friendships.status,
      friendships.requester_id,
      friendships.addressee_id,
      users.id AS user_id,
      users.username,
      users.display_name,
      users.profile_image,
      users.points
    FROM friendships
    INNER JOIN users ON users.id = CASE
      WHEN friendships.requester_id = ? THEN friendships.addressee_id
      ELSE friendships.requester_id
    END
    WHERE friendships.requester_id = ? OR friendships.addressee_id = ?
    ORDER BY friendships.updated_at DESC
  `).all(userId, userId, userId);

  return rows.map(row => ({
    id: row.id,
    status: row.status,
    isIncoming: row.status === 'pending' && row.addressee_id === userId,
    isOutgoing: row.status === 'pending' && row.requester_id === userId,
    user: {
      id: row.user_id,
      username: row.username,
      displayName: row.display_name,
      profileImage: row.profile_image || '',
      points: Number(row.points || 0),
    },
  }));
}


module.exports = {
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
};
