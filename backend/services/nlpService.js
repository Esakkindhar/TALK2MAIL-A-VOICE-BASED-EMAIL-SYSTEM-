// HTTP client for the Python NLP engine. Never throws raw network errors to callers:
// failures become ApiError(503 NLP_UNAVAILABLE / 504 NLP_TIMEOUT) so the backend keeps running.
const { config } = require('../config/env');
const ApiError = require('../utils/ApiError');
const logger = require('../utils/logger');

async function request(pathname, body, timeoutMs = config.nlp.timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${config.nlp.url}${pathname}`, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      throw new ApiError(502, 'NLP_BAD_RESPONSE', 'The NLP engine returned an invalid response.');
    }
    if (!res.ok || data.success === false) {
      const msg = data?.error?.message || `NLP engine error (HTTP ${res.status})`;
      throw new ApiError(res.status >= 500 ? 502 : 400, data?.error?.code || 'NLP_ERROR', msg);
    }
    return data;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err.name === 'AbortError') {
      logger.warn('NLP request timed out', { pathname, timeoutMs });
      throw new ApiError(504, 'NLP_TIMEOUT', 'The language engine took too long to respond. Please try again.');
    }
    logger.warn('NLP engine unreachable', { pathname, code: err.cause?.code || err.code });
    throw ApiError.unavailable(
      'The language engine is not reachable. Make sure the NLP service is running on ' + config.nlp.url,
      'NLP_UNAVAILABLE'
    );
  } finally {
    clearTimeout(timer);
  }
}

/** Analyse a transcript with the current conversation context. */
function processText(text, context) {
  return request('/api/process', { text, context });
}

/** Rewrite / regenerate an email body (tone change etc.). */
function generate(payload) {
  return request('/api/generate', payload);
}

async function health() {
  try {
    const data = await request('/health', null, 2500);
    return { reachable: true, status: data.status, version: data.version };
  } catch (err) {
    return { reachable: false, error: err.message };
  }
}

module.exports = { processText, generate, health };
