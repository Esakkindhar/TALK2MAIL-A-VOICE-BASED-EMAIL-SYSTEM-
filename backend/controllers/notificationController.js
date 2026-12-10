const ApiError = require('../utils/ApiError');
const { ok } = require('../utils/http');
const { toInt } = require('../utils/validators');
const notificationModel = require('../models/notificationModel');

function list(req, res) {
  const result = notificationModel.list(req.user.id, {
    limit: toInt(req.query.limit, 20, { min: 1, max: 100 }),
    unreadOnly: req.query.unread === 'true',
  });
  return ok(res, result.items, 200, { unread: result.unread });
}

function markRead(req, res) {
  const id = toInt(req.params.id, 0);
  if (!notificationModel.markRead(req.user.id, id)) throw ApiError.notFound('Notification not found');
  return ok(res, { id, is_read: true });
}

const markAllRead = (req, res) => ok(res, { updated: notificationModel.markAllRead(req.user.id) });

module.exports = { list, markRead, markAllRead };
