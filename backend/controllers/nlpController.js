const ApiError = require('../utils/ApiError');
const { ok } = require('../utils/http');
const { cleanText, toInt } = require('../utils/validators');
const assistantService = require('../services/assistantService');
const voiceHistoryModel = require('../models/voiceHistoryModel');

const SESSION_RE = /^[0-9a-f-]{36}$/i;

function sessionIdFrom(value, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw ApiError.badRequest('session_id is required', { field: 'session_id' });
    return null;
  }
  if (!SESSION_RE.test(String(value))) throw ApiError.badRequest('session_id is invalid', { field: 'session_id' });
  return String(value);
}

async function processCommand(req, res) {
  const { transcript, draft, selection, context_email_id: contextEmailId } = req.body || {};
  if (!selection && (typeof transcript !== 'string' || !cleanText(transcript))) {
    throw ApiError.badRequest('transcript must be a non-empty string', { field: 'transcript' });
  }
  if (typeof transcript === 'string' && transcript.length > 2000) {
    throw ApiError.badRequest('transcript is too long (max 2000 characters)', { field: 'transcript' });
  }
  const result = await assistantService.processUtterance(req.user, {
    sessionId: sessionIdFrom(req.body.session_id),
    transcript: transcript || '',
    clientDraft: draft && typeof draft === 'object' ? draft : null,
    selection: selection && typeof selection === 'object' ? selection : null,
    contextEmailId: contextEmailId ? toInt(contextEmailId, null) : null,
  });
  return ok(res, result);
}

async function confirm(req, res) {
  const body = req.body || {};
  const confirmed = body.confirm === true || body.confirm === 'true' || body.confirmed === true || body.confirmed === 'true';
  if (!confirmed) {
    throw ApiError.badRequest('Explicit confirmation is required (confirm: true).', { reason: 'confirmation_required' });
  }
  const result = await assistantService.confirmSend(req.user, {
    sessionId: sessionIdFrom(body.session_id, { required: true }),
    draftVersion: body.draft_version === undefined || body.draft_version === '' ? undefined : toInt(body.draft_version, -1),
    uploads: req.files,
  });
  return ok(res, result, 201);
}

const newSession = (req, res) => ok(res, assistantService.newSession(req.user.id), 201);
const getSession = (req, res) => ok(res, assistantService.getSession(req.user.id, sessionIdFrom(req.params.id, { required: true })));
const cancelSession = (req, res) => ok(res, assistantService.cancelSession(req.user.id, sessionIdFrom(req.params.id, { required: true })));

function syncDraft(req, res) {
  if (!req.body || typeof req.body.draft !== 'object') throw ApiError.badRequest('draft object is required');
  return ok(res, assistantService.syncDraft(req.user.id, sessionIdFrom(req.params.id, { required: true }), req.body.draft));
}

const requestConfirmation = (req, res) =>
  ok(res, assistantService.requestConfirmation(req.user.id, sessionIdFrom(req.params.id, { required: true })));

const history = (req, res) => ok(res, voiceHistoryModel.list(req.user.id, toInt(req.query.limit, 20, { min: 1, max: 100 })));
const clearHistory = (req, res) => ok(res, { deleted: voiceHistoryModel.clear(req.user.id) });

module.exports = { processCommand, confirm, newSession, getSession, cancelSession, syncDraft, requestConfirmation, history, clearHistory };
