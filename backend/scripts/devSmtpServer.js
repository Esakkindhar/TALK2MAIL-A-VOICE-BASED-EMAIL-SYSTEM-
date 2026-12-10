// Local SMTP "catcher" for development and testing ONLY.
// It accepts every message and prints it to the console — nothing is delivered to real inboxes.
// Usage:  npm run smtp:dev        then in backend/.env set:
//   SMTP_HOST=127.0.0.1  SMTP_PORT=2525  SMTP_SECURE=false  SMTP_USER=dev  SMTP_PASS=dev
//   EMAIL_FROM="VoiceMail Dev <noreply@voicemail.local>"
const { SMTPServer } = require('smtp-server');
const { simpleParser } = require('mailparser');

const port = Number(process.env.DEV_SMTP_PORT || 2525);
let count = 0;

const server = new SMTPServer({
  secure: false,
  authOptional: true,
  allowInsecureAuth: true,
  disabledCommands: ['STARTTLS'],
  onAuth: (_auth, _session, cb) => cb(null, { user: 'dev' }),
  onData(stream, session, cb) {
    simpleParser(stream)
      .then((mail) => {
        count += 1;
        const rcpts = session.envelope.rcptTo.map((r) => r.address).join(', ');
        console.log(`\n──── Message #${count} ────────────────────────────────────`);
        console.log(`From:    ${mail.from?.text}`);
        console.log(`To:      ${mail.to?.text || ''}`);
        if (mail.cc) console.log(`CC:      ${mail.cc.text}`);
        console.log(`Envelope recipients: ${rcpts}`);
        console.log(`Subject: ${mail.subject}`);
        if (mail.attachments.length) console.log(`Attachments: ${mail.attachments.map((a) => a.filename).join(', ')}`);
        console.log('');
        console.log((mail.text || '').trim());
        cb();
      })
      .catch(cb);
  },
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Dev SMTP catcher listening on 127.0.0.1:${port} — messages are printed here, NOT delivered.`);
});
server.on('error', (err) => {
  console.error(`Dev SMTP server error: ${err.message}`);
  process.exit(1);
});
