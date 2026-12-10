// Applies pending database migrations without starting the server.
const { validateConfig } = require('../config/env');
const { initDatabase, getDb, closeDatabase } = require('../config/database');

try {
  validateConfig();
  initDatabase();
  const rows = getDb().prepare('SELECT id, name, applied_at FROM schema_migrations ORDER BY id').all();
  console.log('Applied migrations:');
  for (const r of rows) console.log(`  ${String(r.id).padStart(3, '0')}_${r.name}  (${r.applied_at})`);
  closeDatabase();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
