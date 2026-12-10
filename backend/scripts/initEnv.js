// Creates backend/.env from .env.example on first run and fills in
// random JWT_SECRET / ENCRYPTION_KEY values. Never overwrites an existing .env.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const envPath = path.join(root, '.env');
const examplePath = path.join(root, '.env.example');

if (fs.existsSync(envPath)) {
  process.exit(0);
}
if (!fs.existsSync(examplePath)) {
  console.error('[init-env] .env.example is missing; cannot create .env');
  process.exit(1);
}

let content = fs.readFileSync(examplePath, 'utf8');
content = content
  .replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${crypto.randomBytes(48).toString('hex')}`)
  .replace(/^ENCRYPTION_KEY=.*$/m, `ENCRYPTION_KEY=${crypto.randomBytes(32).toString('hex')}`);

fs.writeFileSync(envPath, content, { mode: 0o600 });
console.log('[init-env] Created backend/.env with freshly generated secrets.');
console.log('[init-env] Edit backend/.env to add your SMTP settings before sending email.');
