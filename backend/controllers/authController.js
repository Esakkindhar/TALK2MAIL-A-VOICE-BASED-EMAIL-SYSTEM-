const bcrypt = require('bcrypt');
const { config } = require('../config/env');
const ApiError = require('../utils/ApiError');
const { ok } = require('../utils/http');
const { isEmail, cleanHeader, validatePassword } = require('../utils/validators');
const { randomToken } = require('../utils/crypto');
const logger = require('../utils/logger');
const userModel = require('../models/userModel');
const tokenModel = require('../models/tokenModel');
const settingsModel = require('../models/settingsModel');
const { signToken } = require('../middleware/auth');
const emailService = require('../services/emailService');
const notificationService = require('../services/notificationService');

const BCRYPT_ROUNDS = config.isTest ? 4 : 12;
// Used to keep login timing similar whether or not the account exists.
const DUMMY_HASH = bcrypt.hashSync('voicemail-timing-equaliser', BCRYPT_ROUNDS);

/** Creates a verification token and emails it. In development without SMTP the link is returned. */
async function issueVerification(user) {
  const raw = randomToken(32);
  tokenModel.createVerificationToken(user.id, raw);
  const url = `${config.appUrl.replace(/\/$/, '')}/verify-email?token=${raw}`;
  const result = await emailService.sendSystemEmail({
    to: user.email,
    subject: 'Verify your VoiceMail account',
    text:
      `Hi ${user.full_name},\n\nWelcome to VoiceMail! Please confirm your email address by opening this link:\n\n${url}\n\n` +
      'The link expires in 24 hours. If you did not create an account, you can ignore this email.\n\n— VoiceMail',
  });
  const out = { email_sent: result.sent };
  if (!result.sent) {
    out.reason = result.reason;
    if (!config.isProduction) {
      // Development convenience only: SMTP isn't configured, so expose the link to the developer.
      out.dev_verification_url = url;
      logger.info(`[dev] Verification link for user ${user.id}: ${url}`);
    }
  }
  return out;
}

async function register(req, res) {
  const fullName = cleanHeader(req.body.full_name, 100);
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = req.body.password;

  const errors = {};
  if (fullName.length < 2) errors.full_name = 'Please enter your full name';
  if (!isEmail(email)) errors.email = 'Please enter a valid email address';
  const pwProblems = validatePassword(password);
  if (pwProblems.length) errors.password = `Password must contain ${pwProblems.join(', ')}`;
  if (Object.keys(errors).length) throw ApiError.badRequest('Please correct the highlighted fields', { fields: errors });

  if (userModel.findByEmail(email)) {
    throw ApiError.conflict('An account with this email already exists. Try logging in instead.', 'EMAIL_TAKEN', {
      fields: { email: 'This email is already registered' },
    });
  }
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  let user;
  try {
    user = userModel.create({ fullName, email, passwordHash });
  } catch (err) {
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      throw ApiError.conflict('An account with this email already exists.', 'EMAIL_TAKEN');
    }
    throw err;
  }
  const verification = await issueVerification(user);
  notificationService.notify(user.id, {
    type: 'welcome',
    title: 'Welcome to VoiceMail',
    message: 'Add your contacts and an email account in Settings to start sending by voice.',
    link: '/settings',
  });
  return ok(res, { user: userModel.toPublic(user), token: signToken(user), verification }, 201);
}

async function login(req, res) {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!email || !password) throw ApiError.badRequest('Email and password are required');
  const user = userModel.findByEmail(email);
  const valid = await bcrypt.compare(password, user?.password_hash || DUMMY_HASH);
  if (!user || !valid) throw ApiError.unauthorized('Incorrect email or password.', 'INVALID_CREDENTIALS');
  return ok(res, { user: userModel.toPublic(user), token: signToken(user), settings: settingsModel.get(user.id) });
}

function logout(req, res) {
  const { jti, exp } = req.tokenPayload;
  if (jti && exp) tokenModel.revokeJwt(jti, req.user.id, exp);
  return ok(res, { logged_out: true });
}

function me(req, res) {
  return ok(res, {
    user: userModel.toPublic(req.user),
    settings: settingsModel.get(req.user.id),
    require_email_verification: config.requireEmailVerification,
  });
}

function verifyEmail(req, res) {
  const token = String(req.body.token || '').trim();
  if (!/^[a-f0-9]{64}$/.test(token)) throw ApiError.badRequest('Invalid verification link.');
  const result = tokenModel.consumeVerificationToken(token);
  if (result.status === 'invalid') throw ApiError.badRequest('This verification link is invalid.', { reason: 'invalid' });
  if (result.status === 'expired') {
    throw new ApiError(410, 'TOKEN_EXPIRED', 'This verification link has expired. Request a new one.');
  }
  if (result.status === 'used') {
    const u = userModel.findById(result.userId);
    if (u?.email_verified) return ok(res, { verified: true, already: true });
    throw ApiError.badRequest('This verification link was already used.');
  }
  userModel.markVerified(result.userId);
  notificationService.notify(result.userId, { type: 'verified', title: 'Email verified', message: 'Your account is fully activated.' });
  return ok(res, { verified: true });
}

async function resendVerification(req, res) {
  if (req.user.email_verified) return ok(res, { already_verified: true });
  return ok(res, await issueVerification(req.user));
}

async function changePassword(req, res) {
  const { current_password: current, new_password: next } = req.body;
  if (!(await bcrypt.compare(String(current || ''), req.user.password_hash))) {
    throw ApiError.badRequest('Current password is incorrect', { fields: { current_password: 'Incorrect password' } });
  }
  const problems = validatePassword(next);
  if (problems.length) {
    throw ApiError.badRequest(`New password must contain ${problems.join(', ')}`, { fields: { new_password: 'Too weak' } });
  }
  userModel.updatePassword(req.user.id, await bcrypt.hash(next, BCRYPT_ROUNDS));
  return ok(res, { changed: true });
}

module.exports = { register, login, logout, me, verifyEmail, resendVerification, changePassword };
