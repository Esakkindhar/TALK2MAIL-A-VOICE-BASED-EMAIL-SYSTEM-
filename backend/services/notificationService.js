// Persists notifications and pushes them to the user's connected browsers via Socket.IO.
const notificationModel = require('../models/notificationModel');
const logger = require('../utils/logger');

let io = null;

function attachIo(socketServer) {
  io = socketServer;
}

function emitToUser(userId, event, payload) {
  if (io) io.to(`user:${userId}`).emit(event, payload);
}

function notify(userId, { type, title, message = '', link = null }) {
  try {
    const n = notificationModel.create(userId, { type, title, message, link });
    emitToUser(userId, 'notification', n);
    return n;
  } catch (err) {
    // A notification failure must never break the main operation.
    logger.warn('Failed to create notification', { error: err.message, type });
    return null;
  }
}

module.exports = { attachIo, emitToUser, notify };
