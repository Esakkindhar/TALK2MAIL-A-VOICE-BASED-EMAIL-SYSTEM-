export default function LoadingSpinner({ label = 'Loading…', size = 'md', inline = false }) {
  return (
    <div className={`spinner-wrap ${inline ? 'spinner-inline' : ''}`} role="status" aria-live="polite">
      <span className={`spinner spinner-${size}`} aria-hidden="true" />
      {label && <span className="spinner-label">{label}</span>}
    </div>
  );
}
