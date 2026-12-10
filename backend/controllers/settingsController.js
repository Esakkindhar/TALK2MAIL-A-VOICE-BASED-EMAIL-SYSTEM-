const ApiError = require('../utils/ApiError');
const { ok } = require('../utils/http');
const { cleanHeader } = require('../utils/validators');
const settingsModel = require('../models/settingsModel');

const LANG_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/** Whitelists and validates every settings field. */
function readPatch(body) {
  const patch = {};
  const fields = {};
  for (const key of ['preferred_language', 'voice_language']) {
    if (body[key] !== undefined) {
      if (!LANG_RE.test(String(body[key]))) fields[key] = 'Use a language tag like en-IN';
      else patch[key] = String(body[key]);
    }
  }
  for (const key of settingsModel.BOOL_FIELDS) {
    if (body[key] !== undefined) {
      if (typeof body[key] !== 'boolean') fields[key] = 'Must be true or false';
      else patch[key] = body[key];
    }
  }
  if (body.speech_rate !== undefined) {
    const v = Number(body.speech_rate);
    if (!(v >= 0.5 && v <= 2)) fields.speech_rate = 'Must be between 0.5 and 2';
    else patch.speech_rate = Math.round(v * 100) / 100;
  }
  if (body.speech_pitch !== undefined) {
    const v = Number(body.speech_pitch);
    if (!(v >= 0 && v <= 2)) fields.speech_pitch = 'Must be between 0 and 2';
    else patch.speech_pitch = Math.round(v * 100) / 100;
  }
  if (body.voice_name !== undefined) patch.voice_name = body.voice_name ? cleanHeader(body.voice_name, 200) : null;
  if (body.wake_word !== undefined) {
    const w = cleanHeader(body.wake_word, 40).toLowerCase();
    if (w.split(/\s+/).length < 2 || w.length < 5) fields.wake_word = 'Use a phrase of at least two words';
    else patch.wake_word = w;
  }
  if (Object.keys(fields).length) throw ApiError.badRequest('Some settings are invalid', { fields });
  return patch;
}

const get = (req, res) => ok(res, settingsModel.get(req.user.id));
const update = (req, res) => ok(res, settingsModel.update(req.user.id, readPatch(req.body || {})));

module.exports = { get, update };
