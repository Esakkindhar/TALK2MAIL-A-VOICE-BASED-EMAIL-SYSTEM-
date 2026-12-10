import { useCallback, useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { api } from '../services/api';
import AssistantPanel from './AssistantPanel';
import Navbar from './Navbar';
import Sidebar from './Sidebar';
import VerifyBanner from './VerifyBanner';
import WakeWordListener from './WakeWordListener';

const TITLES = {
  '/home': 'Dashboard',
  '/inbox': 'Inbox',
  '/sent': 'Sent',
  '/drafts': 'Drafts',
  '/trash': 'Trash',
  '/compose': 'Compose',
  '/contacts': 'Contacts',
  '/profile': 'Profile',
  '/settings': 'Settings',
};

export default function AppLayout() {
  const { settings } = useAuth();
  const location = useLocation();
  const [sideOpen, setSideOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [startSignal, setStartSignal] = useState(0);
  const [counts, setCounts] = useState({});

  const loadCounts = useCallback(async () => {
    try {
      const s = await api.emails.stats();
      setCounts({ inbox: s.folders.inbox.unread, drafts: s.folders.drafts.total });
    } catch {
      /* counts are decorative */
    }
  }, []);

  useEffect(() => {
    loadCounts();
  }, [location.pathname, loadCounts]);
  useEffect(() => {
    const h = () => loadCounts();
    window.addEventListener('vm:inbox-updated', h);
    window.addEventListener('vm:mail-changed', h);
    return () => {
      window.removeEventListener('vm:inbox-updated', h);
      window.removeEventListener('vm:mail-changed', h);
    };
  }, [loadCounts]);
  useEffect(() => {
    const open = () => setAssistantOpen(true);
    window.addEventListener('vm:open-assistant', open);
    return () => window.removeEventListener('vm:open-assistant', open);
  }, []);

  const onWake = useCallback(() => {
    setAssistantOpen(true);
    setStartSignal((n) => n + 1);
  }, []);

  const onCompose = location.pathname === '/compose';
  const wakeEnabled = Boolean(settings?.wake_word_enabled && settings?.voice_enabled) && !assistantOpen && !onCompose;

  return (
    <div className="app-shell">
      <Sidebar open={sideOpen} onClose={() => setSideOpen(false)} counts={counts} />
      <div className="app-main">
        <Navbar
          title={TITLES[location.pathname] || 'VoiceMail'}
          onMenu={() => setSideOpen(true)}
          onAssistant={() => setAssistantOpen(true)}
          wakeSlot={
            settings?.wake_word_enabled ? (
              <WakeWordListener enabled={wakeEnabled} phrase={settings.wake_word} lang={settings.voice_language} onWake={onWake} />
            ) : null
          }
        />
        <VerifyBanner />
        <main className="app-content" id="main">
          <Outlet />
        </main>
      </div>
      <AssistantPanel open={assistantOpen} onClose={() => setAssistantOpen(false)} startSignal={startSignal} />
    </div>
  );
}
