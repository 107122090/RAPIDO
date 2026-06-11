import { useState } from 'react';
import axios from 'axios';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

function AuthPage({ onAuth }) {
  const [isLogin, setIsLogin] = useState(true);
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'customer', phone: '' });
  const [error, setError] = useState('');

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');

    try {
      const endpoint = isLogin ? `${API_URL}/api/auth/login` : `${API_URL}/api/auth/register`;
      const payload = isLogin ? { email: form.email, password: form.password } : form;
      const response = await axios.post(endpoint, payload);
      localStorage.setItem('token', response.data.token);
      onAuth(response.data.user);
    } catch (err) {
      setError(err.response?.data?.error || 'Authentication failed');
    }
  };

  return (
    <div className="auth-shell">
      <div className="card auth-card">
        <h1>GeoRide</h1>
        <p>Ride booking and matching on localhost.</p>
        <div className="toggle-row">
          <button className={!isLogin ? 'active' : ''} onClick={() => setIsLogin(false)}>Register</button>
          <button className={isLogin ? 'active' : ''} onClick={() => setIsLogin(true)}>Login</button>
        </div>

        <form onSubmit={handleSubmit} className="stack">
          {!isLogin && (
            <>
              <input placeholder="Name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required />
              <input placeholder="Phone" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} />
            </>
          )}
          <input type="email" placeholder="Email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} required />
          <input type="password" placeholder="Password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} required />
          {!isLogin && (
            <select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })}>
              <option value="customer">Customer</option>
              <option value="driver">Driver</option>
            </select>
          )}
          {error && <div className="error">{error}</div>}
          <button type="submit">{isLogin ? 'Log in' : 'Create account'}</button>
        </form>
        <p className="footer-credit">Made by Rishikesh</p>
      </div>
    </div>
  );
}

export default AuthPage;
