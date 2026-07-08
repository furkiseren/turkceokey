// PATCH_ID: ADMIN_PHASE1_AND_RACK_STATS
// server/db/database.js

const path = require('path');
const Database = require('better-sqlite3');

const dbPath = path.join(__dirname, '..', 'okey.sqlite');
const db = new Database(dbPath);

db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    profile_image TEXT,
    points INTEGER NOT NULL DEFAULT 0,
    is_admin INTEGER NOT NULL DEFAULT 0,
    is_banned INTEGER NOT NULL DEFAULT 0,
    ban_reason TEXT,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

  CREATE TABLE IF NOT EXISTS match_history (
    id TEXT PRIMARY KEY,
    game_id TEXT NOT NULL,
    round_number INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    mode TEXT NOT NULL,
    won INTEGER NOT NULL,
    points_delta INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    winner_id TEXT,
    winner_name TEXT,
    finish_reason TEXT,
    finish_discard TEXT,
    finish_rack TEXT,
    played_at INTEGER NOT NULL,
    UNIQUE(game_id, round_number, user_id)
  );

  CREATE INDEX IF NOT EXISTS idx_match_history_user_id ON match_history(user_id);
  CREATE INDEX IF NOT EXISTS idx_match_history_played_at ON match_history(played_at);

  CREATE TABLE IF NOT EXISTS friendships (
    id TEXT PRIMARY KEY,
    requester_id TEXT NOT NULL,
    addressee_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(requester_id, addressee_id),
    FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (addressee_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_friendships_requester_id ON friendships(requester_id);
  CREATE INDEX IF NOT EXISTS idx_friendships_addressee_id ON friendships(addressee_id);
  CREATE INDEX IF NOT EXISTS idx_friendships_status ON friendships(status);
`);


try {
  db.prepare('ALTER TABLE users ADD COLUMN profile_image TEXT').run();
} catch (error) {
  if (!String(error.message || '').includes('duplicate column name')) {
    throw error;
  }
}

try {
  db.prepare('ALTER TABLE users ADD COLUMN points INTEGER NOT NULL DEFAULT 0').run();
} catch (error) {
  if (!String(error.message || '').includes('duplicate column name')) {
    throw error;
  }
}


try {
  db.prepare('ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0').run();
} catch (error) {
  if (!String(error.message || '').includes('duplicate column name')) {
    throw error;
  }
}

try {
  db.prepare('ALTER TABLE users ADD COLUMN is_banned INTEGER NOT NULL DEFAULT 0').run();
} catch (error) {
  if (!String(error.message || '').includes('duplicate column name')) {
    throw error;
  }
}

try {
  db.prepare('ALTER TABLE users ADD COLUMN ban_reason TEXT').run();
} catch (error) {
  if (!String(error.message || '').includes('duplicate column name')) {
    throw error;
  }
}


module.exports = { db };
