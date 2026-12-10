const ApiError = require('../utils/ApiError');
const { ok } = require('../utils/http');
const { isEmail, cleanHeader, cleanText, toInt } = require('../utils/validators');
const contactModel = require('../models/contactModel');

function readContact(body) {
  const name = cleanHeader(body.name, 120);
  const email = String(body.email || '').trim();
  const fields = {};
  if (name.length < 1) fields.name = 'Name is required';
  if (!isEmail(email)) fields.email = 'Enter a valid email address';
  if (Object.keys(fields).length) throw ApiError.badRequest('Please correct the contact details', { fields });
  return { name, email, nickname: cleanHeader(body.nickname, 60) || null, notes: cleanText(body.notes, 500) || null };
}

function idParam(req) {
  const id = toInt(req.params.id, 0);
  if (id <= 0) throw ApiError.badRequest('Invalid contact id');
  return id;
}

const list = (req, res) => ok(res, contactModel.list(req.user.id, cleanText(req.query.q, 100) || undefined));

function create(req, res) {
  const data = readContact(req.body);
  if (contactModel.findByEmail(req.user.id, data.email)) {
    throw ApiError.conflict('A contact with this email already exists', 'CONTACT_EXISTS', { fields: { email: 'Already in your contacts' } });
  }
  return ok(res, contactModel.create(req.user.id, data), 201);
}

function update(req, res) {
  const id = idParam(req);
  if (!contactModel.getById(req.user.id, id)) throw ApiError.notFound('Contact not found');
  const data = readContact(req.body);
  const dup = contactModel.findByEmail(req.user.id, data.email);
  if (dup && dup.id !== id) throw ApiError.conflict('Another contact already uses this email', 'CONTACT_EXISTS');
  return ok(res, contactModel.update(req.user.id, id, data));
}

function remove(req, res) {
  const id = idParam(req);
  if (!contactModel.remove(req.user.id, id)) throw ApiError.notFound('Contact not found');
  return ok(res, { id, deleted: true });
}

module.exports = { list, create, update, remove };
