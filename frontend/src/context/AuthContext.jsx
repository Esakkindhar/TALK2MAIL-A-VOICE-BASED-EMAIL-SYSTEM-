import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { api, API_URL, tokenStore } from '../services/api';
import { useToast } from './ToastContext';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const toast = useToast();
  const [user, setUser] = useState(null);
  const [settings, setSettings] = useState(null);
  const [status, setStatus] = useState(tokenStore.get() ? 'loading' : 'anonymous');
  const [requireVerification, setRequireVerification] = useState(true);
  const [notifications, setNotifications] = useState([]);
  const [unread, setUnread] = useState(0);
  const socketRef = useRef(null);

  const loadNotifications = useCallback(async () => {
    try {
      const { data, meta } = await api.notifications.list({ limit: 20 });
      setNotifications(data);
      setUnread(meta.unread || 0);
    } catch {
      /* non-critical */
    }
  }, []);

  const clearSession = useCallback(() => {
    tokenStore.clear();
    setUser(null);
    setSettings(null);
    setNotifications([]);
    setUnread(0);
    setStatus('anonymous');
    socketRef.current?.disconnect();
    socketRef.current = null;
  }, []);

  const refresh = useCallback(async () => {
    if (!tokenStore.get()) {
      setStatus('anonymous');
      return null;
    }
    try {
      const me = await api.auth.me();
      setUser(me.user);
      setSettings(me.settings);
      setRequireVerification(me.require_email_verification);
      setStatus('authenticated');
      return me;
    } catch (err) {
      if (err.status === 401) clearSession();
      else setStatus('error');
      throw err;
    }
  }, [clearSession]);

  useEffect(() => {
    refresh().catch(() => {});
  }, [refresh]);

  useEffect(() => {
    const onExpired = (e) => {
      if (tokenStore.get()) {
        clearSession();
        toast.info(e.detail || 'Your session ended. Please log in again.');
      }
    };
    window.addEventListener('vm:session-expired', onExpired);
    return () => window.removeEventListener('vm:session-expired', onExpired);
  }, [clearSession, toast]);

  // Real-time notifications over Socket.IO while authenticated.
  useEffect(() => {
    if (status !== 'authenticated') return undefined;
    loadNotifications();
    const socket = io(API_URL, { auth: { token: tokenStore.get() }, transports: ['websocket', 'polling'] });
    socketRef.current = socket;
    socket.on('notification', (n) => {
      setNotifications((list) => [n, ...list].slice(0, 30));
      setUnread((u) => u + 1);
      if (n.type === 'inbox_sync') toast.info(n.message, { title: n.title });
    });
    socket.on('inbox:updated', (payload) => window.dispatchEvent(new CustomEvent('vm:inbox-updated', { detail: payload })));
    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [status, loadNotifications, toast]);

  const login = useCallback(async (email, password) => {
    const res = await api.auth.login({ email, password });
    tokenStore.set(res.token);
    setUser(res.user);
    setSettings(res.settings);
    setStatus('authenticated');
    refresh().catch(() => {});
    return res;
  }, [refresh]);

  // Stores the token but keeps the user on the registration confirmation screen;
  // the session becomes active when the page calls refresh() ("Continue to dashboard").
  const register = useCallback(async (body) => {
    const res = await api.auth.register(body);
    tokenStore.set(res.token);
    return res;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.auth.logout();
    } catch {
      /* token may already be invalid */
    }
    clearSession();
  }, [clearSession]);

  const updateSettings = useCallback(async (patch) => {
    const next = await api.settings.update(patch);
    setSettings(next);
    return next;
  }, []);

  const markNotificationRead = useCallback(async (id) => {
    await api.notifications.markRead(id);
    setNotifications((list) => list.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
    setUnread((u) => Math.max(0, u - 1));
  }, []);

  const markAllNotificationsRead = useCallback(async () => {
    await api.notifications.markAllRead();
    setNotifications((list) => list.map((n) => ({ ...n, is_read: true })));
    setUnread(0);
  }, []);

  const value = useMemo(
    () => ({
      user,
      setUser,
      settings,
      setSettings,
      status,
      isAuthenticated: status === 'authenticated',
      requireVerification,
      login,
      register,
      logout,
      refresh,
      updateSettings,
      notifications,
      unread,
      loadNotifications,
      markNotificationRead,
      markAllNotificationsRead,
    }),
    [user, settings, status, requireVerification, login, register, logout, refresh, updateSettings, notifications, unread, loadNotifications, markNotificationRead, markAllNotificationsRead]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
