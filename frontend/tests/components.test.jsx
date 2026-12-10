import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';

describe('VoiceButton', () => {
  beforeEach(() => vi.resetModules());

  it('shows an unsupported-browser message when the Web Speech API is missing', async () => {
    delete window.SpeechRecognition;
    delete window.webkitSpeechRecognition;
    const { default: VoiceButton } = await import('../src/components/VoiceButton.jsx');
    render(<VoiceButton onTranscript={() => {}} />);
    expect(screen.getByRole('alert')).toHaveTextContent(/isn’t available in this browser/);
    expect(screen.getByRole('button')).toBeDisabled();
  });

  it('streams interim + final transcripts and uses the en-IN default language', async () => {
    let instance;
    window.SpeechRecognition = class {
      constructor() { instance = this; }
      start() { this.onstart?.(); }
      stop() { this.onend?.(); }
      abort() { this.onend?.(); }
    };
    const { default: VoiceButton } = await import('../src/components/VoiceButton.jsx');
    const onTranscript = vi.fn();
    render(<VoiceButton onTranscript={onTranscript} />);
    fireEvent.click(screen.getByRole('button', { name: /tap to speak/i }));
    expect(instance.lang).toBe('en-IN');
    expect(screen.getByText('Listening…')).toBeInTheDocument();
    act(() => instance.onresult({ resultIndex: 0, results: { 0: { 0: { transcript: 'send an' }, isFinal: false }, length: 1 } }));
    expect(screen.getByText(/send an/)).toBeInTheDocument();
    act(() => instance.onresult({ resultIndex: 0, results: { 0: { 0: { transcript: 'send an email to Rahul' }, isFinal: true }, length: 1 } }));
    expect(onTranscript).toHaveBeenCalledWith('send an email to Rahul');
  });

  it('explains microphone permission errors', async () => {
    let instance;
    window.SpeechRecognition = class {
      constructor() { instance = this; }
      start() { this.onstart?.(); }
      stop() {}
      abort() {}
    };
    const { default: VoiceButton } = await import('../src/components/VoiceButton.jsx');
    render(<VoiceButton onTranscript={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /tap to speak/i }));
    act(() => instance.onerror({ error: 'not-allowed' }));
    act(() => instance.onend());
    expect(screen.getByRole('alert')).toHaveTextContent(/Microphone permission was denied/);
  });
});

describe('EmailPreview', () => {
  it('flags missing fields and lists recipients', async () => {
    vi.resetModules();
    vi.doMock('../src/context/SpeechContext', () => ({ useSpeech: () => ({ supported: false }) }));
    const { default: EmailPreview } = await import('../src/components/EmailPreview.jsx');
    render(<EmailPreview draft={{ to: [{ name: 'Rahul', email: 'r@x.com' }], cc: [], bcc: [], subject: '', body: 'Hello' }} />);
    expect(screen.getByText('Rahul')).toBeInTheDocument();
    expect(screen.getByText('Missing subject')).toBeInTheDocument();
  });
});

describe('ProtectedRoute', () => {
  it('redirects anonymous users to /login', async () => {
    vi.resetModules();
    vi.doMock('../src/context/AuthContext', () => ({ useAuth: () => ({ status: 'anonymous' }) }));
    const { default: ProtectedRoute } = await import('../src/components/ProtectedRoute.jsx');
    render(
      <MemoryRouter initialEntries={['/inbox']}>
        <Routes>
          <Route path="/inbox" element={<ProtectedRoute><p>secret</p></ProtectedRoute>} />
          <Route path="/login" element={<p>login page</p>} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText('login page')).toBeInTheDocument();
    expect(screen.queryByText('secret')).not.toBeInTheDocument();
  });
});
