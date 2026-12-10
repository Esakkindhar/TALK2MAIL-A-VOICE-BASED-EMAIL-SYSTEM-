// Recipient chips with contact autocomplete. Free text is accepted only if it is a valid address.
import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { isEmail } from '../utils/format';

export default function RecipientInput({ id, label, value, onChange, placeholder = 'Name or email address', error, autoFocus }) {
  const [text, setText] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [open, setOpen] = useState(false);
  const [localError, setLocalError] = useState('');
  const timer = useRef(null);

  useEffect(() => {
    clearTimeout(timer.current);
    const q = text.trim();
    if (q.length < 1) {
      setSuggestions([]);
      return undefined;
    }
    timer.current = setTimeout(async () => {
      try {
        const list = await api.contacts.list(q);
        setSuggestions(list.filter((c) => !value.some((v) => v.email.toLowerCase() === c.email.toLowerCase())).slice(0, 6));
        setOpen(true);
      } catch {
        setSuggestions([]);
      }
    }, 180);
    return () => clearTimeout(timer.current);
  }, [text, value]);

  const add = (entry) => {
    if (value.some((v) => v.email.toLowerCase() === entry.email.toLowerCase())) return;
    onChange([...value, entry]);
    setText('');
    setSuggestions([]);
    setLocalError('');
  };

  const commit = () => {
    const raw = text.trim().replace(/[,;]$/, '');
    if (!raw) return;
    if (isEmail(raw)) add({ name: '', email: raw });
    else if (suggestions.length === 1) add({ name: suggestions[0].name, email: suggestions[0].email });
    else setLocalError(`"${raw}" isn’t a valid email address or a single matching contact.`);
  };

  const onKeyDown = (e) => {
    if (['Enter', ',', ';', 'Tab'].includes(e.key) && text.trim()) {
      e.preventDefault();
      commit();
    } else if (e.key === 'Backspace' && !text && value.length) {
      onChange(value.slice(0, -1));
    }
  };

  return (
    <div className={`field recipient-field ${error || localError ? 'has-error' : ''}`}>
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <div className="chip-input">
        {value.map((r) => (
          <span key={r.email} className="chip" title={r.email}>
            {r.name ? `${r.name} <${r.email}>` : r.email}
            <button type="button" onClick={() => onChange(value.filter((v) => v.email !== r.email))} aria-label={`Remove ${r.email}`}>
              ×
            </button>
          </span>
        ))}
        <input
          id={id}
          value={text}
          autoFocus={autoFocus}
          onChange={(e) => {
            setText(e.target.value);
            setLocalError('');
          }}
          onKeyDown={onKeyDown}
          onBlur={() => setTimeout(() => {
            setOpen(false);
            if (text.trim()) commit();
          }, 150)}
          onFocus={() => suggestions.length && setOpen(true)}
          placeholder={value.length ? '' : placeholder}
          autoComplete="off"
          aria-invalid={Boolean(error || localError)}
        />
        {open && suggestions.length > 0 && (
          <ul className="suggestions" role="listbox">
            {suggestions.map((c) => (
              <li key={c.id}>
                <button type="button" role="option" aria-selected="false" onMouseDown={(e) => e.preventDefault()} onClick={() => add({ name: c.name, email: c.email })}>
                  <strong>{c.name}</strong>
                  <span>{c.email}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {(error || localError) && <p className="field-error">{localError || error}</p>}
    </div>
  );
}
