// Verifies that the better-sqlite3 native binding loads before the server starts.
// Fails loudly (non-zero exit) instead of letting the server crash later.
try {
  const Database = require('better-sqlite3');
  const db = new Database(':memory:');
  const row = db.prepare('select sqlite_version() as v').get();
  db.close();
  console.log(`SQLite binding working (SQLite ${row.v}, Node ${process.version})`);
} catch (err) {
  console.error('\n[sqlite-check] better-sqlite3 native binding failed to load.');
  console.error(`[sqlite-check] ${err.message}\n`);
  console.error('Fix on Windows 11:');
  console.error('  1. Make sure you are on Node.js 22 LTS:   node -v');
  console.error('  2. Delete node_modules and reinstall:    rmdir /s /q node_modules && npm install');
  console.error('  3. If npm blocked install scripts, approve better-sqlite3 (see documentation/SETUP_GUIDE.md)');
  console.error('  4. If no prebuilt binary exists, install "Visual Studio Build Tools" with the');
  console.error('     "Desktop development with C++" workload, then run: npm rebuild better-sqlite3\n');
  process.exit(1);
}
