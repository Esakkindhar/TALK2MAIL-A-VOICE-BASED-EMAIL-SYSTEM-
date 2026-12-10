import { Link } from 'react-router-dom';
import Icon from '../components/Icon';
import Logo from '../components/Logo';
import Navbar from '../components/Navbar';

const FEATURES = [
  { icon: 'mic', title: 'Speak Naturally', text: 'Say what you mean the way you would to a colleague. No forms, no field-by-field dictation.' },
  { icon: 'sparkles', title: 'AI Understands', text: 'Intent recognition and entity extraction find the recipient, CC, subject, dates and message.' },
  { icon: 'eye', title: 'Review Before Sending', text: 'Every email is shown and can be read aloud. Nothing leaves until you clearly say yes.' },
  { icon: 'check', title: 'Know What Happened', text: 'You hear the real delivery result. A failed send is never reported as a success.' },
  { icon: 'users', title: 'Smart Contacts', text: 'Names are matched to your contacts. If it is ambiguous, VoiceMail asks — it never guesses an address.' },
  { icon: 'inbox', title: 'Complete Email Workspace', text: 'Inbox sync over IMAP, sent mail, drafts, trash, reply, reply-all and forward with attachments.' },
];

const STEPS = [
  { n: '01', title: 'Speak', text: '“Send an email to Rahul explaining that I completed the project and will submit the report tomorrow.”' },
  { n: '02', title: 'Understand', text: 'The NLP engine detects the compose intent, resolves Rahul from your contacts and extracts the message.' },
  { n: '03', title: 'Review', text: 'A structured email with greeting, subject and sign-off appears. Ask to hear it, change the tone or add CC.' },
  { n: '04', title: 'Confirm & send', text: 'Say “yes” to send. VoiceMail delivers through your provider and tells you exactly what happened.' },
];

export default function Landing() {
  return (
    <div className="landing">
      <Navbar variant="landing" />

      <section className="hero">
        <div className="hero-bg" aria-hidden="true">
          <span className="blob blob-1" />
          <span className="blob blob-2" />
          <span className="blob blob-3" />
          <span className="grid-overlay" />
        </div>
        <div className="container hero-inner">
          <div className="hero-copy">
            <span className="pill"><Icon name="sparkles" size={14} /> AI-powered voice email assistant</span>
            <h1>Email should feel as natural as speaking.</h1>
            <p className="hero-lead">
              VoiceMail turns your natural language into complete emails. Speak your intention, let AI understand it, review the message, and send it with confidence.
            </p>
            <div className="hero-actions">
              <Link to="/register" className="btn btn-primary btn-lg">Get Started — it’s free</Link>
              <a href="#how-it-works" className="btn btn-ghost-light btn-lg"><Icon name="play" size={14} /> See how it works</a>
            </div>
            <ul className="hero-trust">
              <li><Icon name="shield" size={15} /> Never sends without your confirmation</li>
              <li><Icon name="lock" size={15} /> Encrypted credentials</li>
            </ul>
          </div>

          <div className="hero-visual" aria-label="Product illustration">
            <div className="mock-window">
              <div className="mock-bar"><i /><i /><i /><span>VoiceMail · Compose</span></div>
              <div className="mock-body">
                <div className="mock-voice">
                  <span className="mock-mic"><Icon name="mic" size={18} /></span>
                  <div className="mock-wave">{Array.from({ length: 22 }).map((_, i) => <i key={i} style={{ animationDelay: `${(i % 6) * 0.11}s` }} />)}</div>
                </div>
                <p className="mock-transcript">“Tell Rahul the meeting is postponed to Monday.”</p>
                <div className="mock-email">
                  <div className="mock-row"><span>To</span><b>Rahul Sharma</b></div>
                  <div className="mock-row"><span>Subject</span><b>Meeting Postponement</b></div>
                  <div className="mock-text">
                    Hi Rahul,<br /><br />I wanted to let you know that the meeting is postponed to Monday.<br /><br />Best regards
                  </div>
                </div>
                <div className="mock-confirm">
                  <span>Would you like to send this email?</span>
                  <b className="mock-yes">Yes, send</b>
                </div>
              </div>
            </div>
            <div className="float-card float-1"><Icon name="check" size={14} /> Intent: compose_email</div>
            <div className="float-card float-2"><Icon name="volume" size={14} /> Reading it back…</div>
          </div>
        </div>
      </section>

      <section id="features" className="section">
        <div className="container">
          <div className="section-head">
            <span className="eyebrow">Features</span>
            <h2>Everything you need to email by voice</h2>
            <p className="muted">Designed for speed, accuracy and peace of mind — from the first word to the delivery receipt.</p>
          </div>
          <div className="feature-grid">
            {FEATURES.map((f) => (
              <article key={f.title} className="feature-card">
                <span className="feature-icon"><Icon name={f.icon} size={22} /></span>
                <h3>{f.title}</h3>
                <p>{f.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section id="how-it-works" className="section section-tint">
        <div className="container">
          <div className="section-head">
            <span className="eyebrow">How it works</span>
            <h2>From a sentence to a sent email in four steps</h2>
          </div>
          <ol className="workflow">
            {STEPS.map((s) => (
              <li key={s.n} className="workflow-step">
                <span className="workflow-num">{s.n}</span>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="voice-ai" className="section section-dark">
        <div className="container split">
          <div>
            <span className="eyebrow eyebrow-light">Voice AI</span>
            <h2>Understands meaning, not just words</h2>
            <p>
              The Python NLP engine combines command processing, semantic interpretation and entity extraction. “Tell Rahul that the meeting is postponed” becomes a
              composition request with a recipient, a generated subject and a properly worded message.
            </p>
            <ul className="check-list">
              <li><Icon name="check" size={16} /> Recognises compose, reply, forward, read, search, delete, save, confirm and cancel</li>
              <li><Icon name="check" size={16} /> Keeps context: “Add Priya in CC” never replaces the primary recipient</li>
              <li><Icon name="check" size={16} /> Understands spoken addresses like “rahul at example dot com”</li>
            </ul>
          </div>
          <div className="ai-visual" aria-hidden="true">
            <div className="ai-wave">{Array.from({ length: 36 }).map((_, i) => <i key={i} style={{ animationDelay: `${(i % 9) * 0.09}s` }} />)}</div>
            <pre className="ai-json">{`{
  "intent": "compose_email",
  "entities": {
    "recipients": [{ "name": "Rahul" }],
    "subject": "Meeting Postponement",
    "message": "The meeting is postponed to Monday.",
    "date": "monday"
  },
  "requires_confirmation": true
}`}</pre>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="container split split-reverse">
          <div className="review-visual" aria-hidden="true">
            <div className="state-flow">
              {['Listening', 'Processing', 'Composing', 'Review', 'Awaiting confirmation', 'Sent'].map((s, i) => (
                <span key={s} className={`flow-node ${i === 4 ? 'is-current' : ''}`}>{s}</span>
              ))}
            </div>
          </div>
          <div>
            <span className="eyebrow">Review before send</span>
            <h2>You stay in control of every message</h2>
            <p className="muted">
              A strict confirmation state machine guards every send. Unrelated speech is never treated as a “yes”, edits after review require a fresh confirmation,
              duplicate sends are blocked, and “cancel” stops everything immediately.
            </p>
            <Link to="/register" className="btn btn-primary">Try it now</Link>
          </div>
        </div>
      </section>

      <section id="security" className="section section-tint">
        <div className="container">
          <div className="section-head">
            <span className="eyebrow">Security</span>
            <h2>Private by design</h2>
          </div>
          <div className="security-grid">
            {[
              ['lock', 'Hashed passwords', 'Account passwords are hashed with bcrypt and never stored in plain text.'],
              ['shield', 'Encrypted provider credentials', 'SMTP and IMAP app passwords are encrypted with AES-256-GCM at rest.'],
              ['users', 'Strict data isolation', 'Every email, contact and setting is scoped to your account on the server.'],
              ['mic', 'No audio stored', 'Speech is transcribed in your browser. Only the text of your commands is processed.'],
            ].map(([icon, title, text]) => (
              <div key={title} className="security-item">
                <span className="feature-icon"><Icon name={icon} size={20} /></span>
                <div><h3>{title}</h3><p className="muted">{text}</p></div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="section cta-section">
        <div className="container cta-card">
          <h2>Ready to write your next email by voice?</h2>
          <p>Create a free account, connect your email provider and start speaking.</p>
          <div className="hero-actions">
            <Link to="/register" className="btn btn-light btn-lg">Get Started</Link>
            <Link to="/login" className="btn btn-ghost-light btn-lg">Log in</Link>
          </div>
        </div>
      </section>

      <footer className="footer">
        <div className="container footer-inner">
          <Logo />
          <nav className="footer-links" aria-label="Footer">
            <a href="#features">Features</a>
            <a href="#how-it-works">How It Works</a>
            <a href="#voice-ai">Voice AI</a>
            <a href="#security">Security</a>
          </nav>
          <p className="muted">© {new Date().getFullYear()} VoiceMail. Built with React, Node.js, Python and SQLite.</p>
        </div>
      </footer>
    </div>
  );
}
