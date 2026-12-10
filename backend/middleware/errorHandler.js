const multer = require('multer');
const ApiError = require('../utils/ApiError');
const logger = require('../utils/logger');
const { config } = require('../config/env');

function notFound(req, _res, next) {
  next(ApiError.notFound(`Route not found: ${req.method} ${req.path}`));
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  let status = err.status || 500;
  let code = err.code || 'INTERNAL_ERROR';
  let message = err.message || 'Unexpected error';
  let details = err.details;

  if (err instanceof multer.MulterError) {
    status = 400;
    code = 'UPLOAD_ERROR';
    message =
      err.code === 'LIMIT_FILE_SIZE'
        ? `Attachment is too large (max ${Math.round(config.attachments.maxBytes / 1048576)} MB per file).`
        : err.code === 'LIMIT_FILE_COUNT'
          ? `Too many attachments (max ${config.attachments.maxCount}).`
          : `Upload error: ${err.message}`;
  } else if (err.type === 'entity.parse.failed') {
    status = 400;
    code = 'INVALID_JSON';
    message = 'Request body is not valid JSON.';
  } else if (err.type === 'entity.too.large') {
    status = 413;
    code = 'PAYLOAD_TOO_LARGE';
    message = 'Request body is too large.';
  } else if (typeof code === 'string' && code.startsWith('SQLITE')) {
    status = code === 'SQLITE_CONSTRAINT_UNIQUE' ? 409 : 500;
    message = status === 409 ? 'A record with these details already exists.' : 'A database error occurred.';
    code = status === 409 ? 'CONFLICT' : 'DATABASE_ERROR';
    details = undefined;
  } else if (!(err instanceof ApiError) && !err.status) {
    status = 500;
    code = 'INTERNAL_ERROR';
    message = 'Something went wrong on the server.';
    details = undefined;
  }

  if (status >= 500 && !(err instanceof ApiError)) {
    logger.error(`${req.method} ${req.originalUrl} → ${status} ${code}`, { message: err.message, stack: config.isProduction ? undefined : err.stack?.split('\n').slice(0, 4).join(' | ') });
  } else if (status >= 500) {
    // Handled upstream failures (SMTP / IMAP / NLP unavailable): no stack trace needed.
    logger.warn(`${req.method} ${req.originalUrl} → ${status} ${code}: ${message}`);
  } else {
    logger.debug(`${req.method} ${req.originalUrl} → ${status} ${code}`);
  }

  res.status(status).json({ success: false, error: { code, message, ...(details ? { details } : {}) } });
}

module.exports = { notFound, errorHandler };
