const http = require('http');
const { Server } = require('socket.io');
const { config, validateConfig } = require('./config/env');
const { initDatabase, closeDatabase } = require('./config/database');
const logger = require('./utils/logger');

function start() {
  try {
    validateConfig();
    initDatabase();
  } catch (err) {
    logger.error(err.message);
    process.exit(1);
  }

  // Required after the database is ready.
  const { createApp } = require('./app');
  const { verifyToken } = require('./middleware/auth');
  const notificationService = require('./services/notificationService');
  const imapService = require('./services/imapService');
  const tokenModel = require('./models/tokenModel');
  const sessionModel = require('./models/sessionModel');
  const nlpService = require('./services/nlpService');

  const app = createApp();
  const server = http.createServer(app);

  const io = new Server(server, { cors: { origin: config.clientOrigins } });
  io.use((socket, next) => {
    try {
      const { user } = verifyToken(socket.handshake.auth?.token || '');
      socket.data.userId = user.id;
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });
  io.on('connection', (socket) => socket.join(`user:${socket.data.userId}`));
  notificationService.attachIo(io);

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') logger.error(`Port ${config.port} is already in use. Stop the other process or change PORT in backend/.env.`);
    else logger.error('HTTP server error', { message: err.message });
    process.exit(1);
  });

  server.listen(config.port, async () => {
    logger.info(`VoiceMail API listening on http://localhost:${config.port}`);
    logger.info(`Allowed client origins: ${config.clientOrigins.join(', ')}`);
    if (!config.smtp.configured) logger.warn('System SMTP is not configured (SMTP_HOST / EMAIL_FROM). Users must add an email account to send mail.');
    const nlp = await nlpService.health();
    if (nlp.reachable) logger.info(`NLP engine reachable at ${config.nlp.url}`);
    else logger.warn(`NLP engine NOT reachable at ${config.nlp.url} — voice commands will fail until it is started.`);
  });

  imapService.startScheduler();
  const housekeeping = setInterval(() => {
    try {
      tokenModel.purgeExpired();
      sessionModel.purgeOld(7);
    } catch (err) {
      logger.warn('Housekeeping failed', { message: err.message });
    }
  }, 60 * 60 * 1000);
  housekeeping.unref();

  const shutdown = (signal) => {
    logger.info(`${signal} received, shutting down`);
    imapService.stopScheduler();
    io.close();
    server.close(() => {
      closeDatabase();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => logger.error('Unhandled promise rejection', { message: String(reason?.message || reason) }));
}

start();
