const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { config } = require('../config/env');
const ApiError = require('../utils/ApiError');
const userModel = require('../models/userModel');
const tokenModel = require('../models/tokenModel');

function signToken(user) {
  return jwt.sign({ sub: String(user.id), jti: crypto.randomUUID() }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
    algorithm: 'HS256',
  });
}

/** Verifies a raw JWT string and returns { user, payload }. Throws ApiError on failure. */
function verifyToken(token) {
  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw ApiError.unauthorized('Your session has expired. Please log in again.', 'TOKEN_EXPIRED');
    }
    throw ApiError.unauthorized('Invalid authentication token.', 'TOKEN_INVALID');
  }
  if (payload.jti && tokenModel.isJwtRevoked(payload.jti)) {
    throw ApiError.unauthorized('This session has been logged out.', 'TOKEN_REVOKED');
  }
  const user = userModel.findById(Number(payload.sub));
  if (!user) throw ApiError.unauthorized('Account no longer exists.', 'TOKEN_INVALID');
  return { user, payload };
}

function requireAuth(req, _res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return next(ApiError.unauthorized());
  try {
    const { user, payload } = verifyToken(token);
    req.user = user;
    req.tokenPayload = payload;
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = { signToken, verifyToken, requireAuth };
