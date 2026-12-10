import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import LoadingSpinner from './LoadingSpinner';

export default function ProtectedRoute({ children }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') {
    return (
      <div className="page-center">
        <LoadingSpinner label="Restoring your session…" />
      </div>
    );
  }
  if (status === 'error') {
    return (
      <div className="page-center">
        <div className="card state-card">
          <h2>Can’t reach VoiceMail</h2>
          <p className="muted">The backend server is not responding. Make sure it is running on port 5000, then reload.</p>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            Retry
          </button>
        </div>
      </div>
    );
  }
  if (status !== 'authenticated') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return children;
}
