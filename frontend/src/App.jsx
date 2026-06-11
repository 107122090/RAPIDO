import { useEffect, useState } from 'react';
import axios from 'axios';
import AuthPage from './pages/AuthPage.jsx';
import CustomerDashboard from './pages/CustomerDashboard.jsx';
import DriverDashboard from './pages/DriverDashboard.jsx';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) {
      setLoading(false);
      return;
    }

    axios.get(`${API_URL}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } })
      .then((response) => {
        setUser(response.data.user);
      })
      .catch(() => {
        localStorage.removeItem('token');
      })
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return <div className="app-shell">Loading...</div>;
  }

  if (!user) {
    return <AuthPage onAuth={(userData) => setUser(userData)} />;
  }

  return user.role === 'driver' ? <DriverDashboard user={user} onLogout={() => setUser(null)} /> : <CustomerDashboard user={user} onLogout={() => setUser(null)} />;
}

export default App;
