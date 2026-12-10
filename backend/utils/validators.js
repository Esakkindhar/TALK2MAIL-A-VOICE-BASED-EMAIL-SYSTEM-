const ApiError = require('./ApiError');

// Pragmatic RFC 5322 subset: local@domain.tld, no spaces, no control characters.
const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

function isEmail(value) {
  return typeof value === 'string' && value.length <= 254 && EMAIL_RE.test(value.trim());
}

/** Removes control characters (except tab/newline) and trims. */
function cleanText(value, max = 10000) {
  if (value === undefined || value === null) return '';
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, max);
}

/** Single-line header-safe text (strips CR/LF to prevent header injection). */
function cleanHeader(value, max = 998) {
  return cleanText(value, max).replace(/[\r\n]+/g, ' ');
}

/**
 * Accepts an array of strings / {name,email} objects, a JSON string, or a
 * comma/semicolon separated string. Returns [{ name, email }]. Throws on invalid addresses.
 */
function parseAddressList(input, fieldName = 'to') {
  if (input === undefined || input === null || input === '') return [];
  let list = input;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed.startsWith('[')) {
      try {
        list = JSON.parse(trimmed);
      } catch {
        throw ApiError.badRequest(`${fieldName} is not valid JSON`);
      }
    } else {
      list = trimmed.split(/[;,]/);
    }
  }
  if (!Array.isArray(list)) list = [list];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    let name = '';
    let email = '';
    if (typeof item === 'string') {
      const m = item.match(/^\s*"?([^"<]*)"?\s*<([^>]+)>\s*$/);
      if (m) {
        name = m[1].trim();
        email = m[2].trim();
      } else {
        email = item.trim();
      }
    } else if (item && typeof item === 'object') {
      name = cleanHeader(item.name || '', 120);
      email = String(item.email || '').trim();
    }
    if (!email) continue;
    if (!isEmail(email)) {
      throw ApiError.badRequest(`Invalid email address in ${fieldName}: ${email.slice(0, 80)}`, { field: fieldName });
    }
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name: cleanHeader(name, 120), email });
  }
  if (out.length > 50) throw ApiError.badRequest(`Too many recipients in ${fieldName} (max 50)`);
  return out;
}

function validatePassword(password) {
  const problems = [];
  if (typeof password !== 'string' || password.length < 8) problems.push('at least 8 characters');
  if (typeof password === 'string' && password.length > 128) problems.push('at most 128 characters');
  if (!/[a-z]/.test(password || '')) problems.push('a lowercase letter');
  if (!/[A-Z]/.test(password || '')) problems.push('an uppercase letter');
  if (!/[0-9]/.test(password || '')) problems.push('a number');
  return problems;
}

function toInt(value, fallback, { min = -Infinity, max = Infinity } = {}) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

module.exports = { isEmail, cleanText, cleanHeader, parseAddressList, validatePassword, toInt };
