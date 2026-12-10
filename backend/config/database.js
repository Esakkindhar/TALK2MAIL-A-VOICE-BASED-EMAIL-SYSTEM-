const fs = require('fs');
const path = require('path');
const { config } = require('./env');
const logger = require('../utils/logger');
const migrations = require('../migrations');

let db = null;

function nowIso() {
  return new Date().toISOString();
}

/** Applies pending migrations inside a transaction each. Existing data is never dropped. */
function runMigrations(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id          INTEGER PRIMARY KEY,
      name        TEXT NOT NULL,
      applied_at  TEXT NOT NULL
    );
  `);
  const applied = new Set(database.prepare('SELECT id FROM schema_migrations').all().map((r) => r.id));
  const insert = database.prepare('INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)');
  const appliedNow = [];
  for (const m of migrations) {
    if (applied.has(m.id)) continue;
    const apply = database.transaction(() => {
      if (typeof m.up === 'function') m.up(database);
      else database.exec(m.up);
      insert.run(m.id, m.name, nowIso());
    });
    apply();
    appliedNow.push(`${m.id}_${m.name}`);
  }
  return appliedNow;
}

/** Opens (or returns) the shared connection and applies migrations. */
function initDatabase(filePath = config.databasePath) {
  if (db) return db;
  try {
    if (filePath !== ':memory:') {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
    }
    db = new (require('better-sqlite3'))(filePath);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    db.pragma('synchronous = NORMAL');
    const applied = runMigrations(db);
    if (applied.length) logger.info('Database migrations applied', { applied });
    logger.info('SQLite database ready', { file: filePath === ':memory:' ? ':memory:' : path.basename(filePath) });
    return db;
  } catch (err) {
    db = null;
    const wrapped = new Error(`Failed to initialise SQLite database: ${err.message}`);
    wrapped.code = 'DB_INIT_FAILED';
    throw wrapped;
  }
}

function getDb() {
  if (!db) throw new Error('Database has not been initialised. Call initDatabase() first.');
  return db;
}

function closeDatabase() {
  if (db) {
    db.close();
    db = null;
  }
}

function isHealthy() {
  try {
    return getDb().prepare('SELECT 1 AS ok').get().ok === 1;
  } catch {
    return false;
  }
}

module.exports = { initDatabase, getDb, closeDatabase, isHealthy, runMigrations, nowIso };
