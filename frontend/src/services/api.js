// Single HTTP client for the VoiceMail backend. Every page uses these functions —
// there are no mocked or frontend-only data sources.
import axios from 'axios';

export const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/$/, '');
const TOKEN_KEY = 'vm_token';

export const tokenStore = {
  get: () => {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set: (t) => {
    try {
      localStorage.setItem(TOKEN_KEY, t);
    } catch {
      /* storage unavailable */
    }
  },
  clear: () => {
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {
      /* storage unavailable */
    }
  },
};

const http = axios.create({ baseURL: `${API_URL}/api`, timeout: 30000 });

http.interceptors.request.use((config) => {
  const token = tokenStore.get();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

/** Normalised error shape: { status, code, message, fields, details } */
export class ApiRequestError extends Error {
  constructor({ status, code, message, details }) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details || {};
    this.fields = details?.fields || {};
  }
}

http.interceptors.response.use(
  (res) => res,
  (error) => {
    if (error.response) {
      const body = error.response.data || {};
      const err = new ApiRequestError({
        status: error.response.status,
        code: body.error?.code || 'HTTP_ERROR',
        message: body.error?.message || `Request failed (${error.response.status})`,
        details: body.error?.details,
      });
      if (error.response.status === 401 && ['TOKEN_EXPIRED', 'TOKEN_INVALID', 'TOKEN_REVOKED'].includes(err.code)) {
        window.dispatchEvent(new CustomEvent('vm:session-expired', { detail: err.message }));
      }
      return Promise.reject(err);
    }
    const timedOut = error.code === 'ECONNABORTED';
    return Promise.reject(
      new ApiRequestError({
        status: 0,
        code: timedOut ? 'TIMEOUT' : 'NETWORK_ERROR',
        message: timedOut
          ? 'The server took too long to respond. Please try again.'
          : `Cannot reach the VoiceMail server at ${API_URL}. Is the backend running?`,
      })
    );
  }
);

const data = (p) => p.then((r) => r.data.data);
const withMeta = (p) => p.then((r) => ({ data: r.data.data, meta: r.data.meta || {} }));

/** Builds multipart form data when files are present, otherwise returns a plain object. */
function payload(fields, files) {
  if (!files || files.length === 0) return fields;
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null) continue;
    fd.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  }
  for (const f of files) fd.append('attachments', f);
  return fd;
}

export const api = {
  health: () => data(http.get('/health')),

  auth: {
    register: (body) => data(http.post('/auth/register', body)),
    login: (body) => data(http.post('/auth/login', body)),
    logout: () => data(http.post('/auth/logout')),
    me: () => data(http.get('/auth/me')),
    verifyEmail: (token) => data(http.post('/auth/verify-email', { token })),
    resendVerification: () => data(http.post('/auth/resend-verification')),
    changePassword: (body) => data(http.post('/auth/change-password', body)),
  },

  emails: {
    list: (params) => withMeta(http.get('/emails', { params })),
    stats: () => data(http.get('/emails/stats')),
    get: (id) => data(http.get(`/emails/${id}`)),
    send: (fields, files) => data(http.post('/emails/send', payload({ ...fields, confirmed: true }, files))),
    saveDraft: (fields, files) => data(http.post('/emails/draft', payload(fields, files))),
    update: (id, body) => data(http.put(`/emails/${id}`, body)),
    remove: (id, permanent = false) => data(http.delete(`/emails/${id}`, { params: permanent ? { permanent: true } : {} })),
    emptyTrash: () => data(http.delete('/emails/trash')),
    template: (id, mode) => data(http.get(`/emails/${id}/compose-template`, { params: { mode } })),
    reply: (id, fields, files) => data(http.post(`/emails/${id}/reply`, payload({ ...fields, confirmed: true }, files))),
    forward: (id, fields, files) => data(http.post(`/emails/${id}/forward`, payload({ ...fields, confirmed: true }, files))),
    sync: () => data(http.post('/emails/sync', null, { timeout: 120000 })),
    removeAttachment: (id, attId) => data(http.delete(`/emails/${id}/attachments/${attId}`)),
    downloadAttachment: async (emailId, att) => {
      const res = await http.get(`/emails/${emailId}/attachments/${att.id}`, { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = att.original_name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    },
  },

  nlp: {
    process: (body) => data(http.post('/nlp/process', body)),
    confirm: (fields, files) => data(http.post('/nlp/confirm', payload({ ...fields, confirm: true }, files), { timeout: 90000 })),
    newSession: () => data(http.post('/nlp/sessions')),
    getSession: (id) => data(http.get(`/nlp/sessions/${id}`)),
    syncDraft: (id, draft) => data(http.put(`/nlp/sessions/${id}/draft`, { draft })),
    requestConfirmation: (id) => data(http.post(`/nlp/sessions/${id}/request-confirmation`)),
    cancel: (id) => data(http.post(`/nlp/sessions/${id}/cancel`)),
    history: (limit = 20) => data(http.get('/nlp/history', { params: { limit } })),
    clearHistory: () => data(http.delete('/nlp/history')),
  },

  contacts: {
    list: (q) => data(http.get('/contacts', { params: q ? { q } : {} })),
    create: (body) => data(http.post('/contacts', body)),
    update: (id, body) => data(http.put(`/contacts/${id}`, body)),
    remove: (id) => data(http.delete(`/contacts/${id}`)),
  },

  profile: {
    get: () => data(http.get('/profile')),
    update: (body) => data(http.put('/profile', body)),
    uploadAvatar: (file) => {
      const fd = new FormData();
      fd.append('avatar', file);
      return data(http.post('/profile/avatar', fd));
    },
  },

  settings: {
    get: () => data(http.get('/settings')),
    update: (body) => data(http.put('/settings', body)),
  },

  accounts: {
    list: () => withMeta(http.get('/accounts')),
    create: (body) => data(http.post('/accounts', body)),
    update: (id, body) => data(http.put(`/accounts/${id}`, body)),
    remove: (id) => data(http.delete(`/accounts/${id}`)),
    test: (id) => data(http.post(`/accounts/${id}/test`, null, { timeout: 60000 })),
    sync: (id) => data(http.post(`/accounts/${id}/sync`, null, { timeout: 120000 })),
  },

  notifications: {
    list: (params) => withMeta(http.get('/notifications', { params })),
    markRead: (id) => data(http.put(`/notifications/${id}/read`)),
    markAllRead: () => data(http.put('/notifications/read-all')),
  },
};

export const assetUrl = (path) => (path ? `${API_URL}${path}` : null);
