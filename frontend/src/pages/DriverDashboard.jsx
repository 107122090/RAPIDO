import { useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import L from 'leaflet';
import { io } from 'socket.io-client';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

function DriverDashboard({ user, onLogout }) {
  const [online, setOnline] = useState(false);
  const [position, setPosition] = useState({ latitude: 12.9716, longitude: 77.5946 });
  const [drivers, setDrivers] = useState([]);
  const [incomingRide, setIncomingRide] = useState(null);
  const [history, setHistory] = useState([]);
  const [statusMessage, setStatusMessage] = useState('');
  const mapRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const markerLayerRef = useRef(null);
  const routeLayerRef = useRef(null);

  const socket = useMemo(() => io(API_URL, { auth: { token: localStorage.getItem('token') } }), []);

  useEffect(() => {
    if (!mapRef.current || mapInstanceRef.current) return;

    const map = L.map(mapRef.current).setView([position.latitude, position.longitude], 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map);

    markerLayerRef.current = L.layerGroup().addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      markerLayerRef.current = null;
      routeLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    socket.on('driver-locations-update', (payload) => setDrivers(payload));
    socket.on('ride-request', (payload) => {
      setIncomingRide(payload);
      setStatusMessage('New ride request received');
    });
    socket.on('ride-status', (payload) => {
      setStatusMessage(`Ride ${payload.status}`);
    });

    return () => socket.disconnect();
  }, [socket]);

  useEffect(() => {
    loadHistory();
  }, []);

  useEffect(() => {
    if (!mapInstanceRef.current || !markerLayerRef.current || !routeLayerRef.current) return;

    markerLayerRef.current.clearLayers();
    routeLayerRef.current.clearLayers();

    L.marker([position.latitude, position.longitude]).addTo(markerLayerRef.current).bindPopup('You');
    drivers.filter((driver) => driver.userId !== user.id).forEach((driver) => {
      L.marker([driver.latitude, driver.longitude]).addTo(markerLayerRef.current).bindPopup(driver.name);
    });

    if (incomingRide) {
      L.polyline([[position.latitude, position.longitude], [incomingRide.pickup.lat, incomingRide.pickup.lng]], { color: '#ef4444' }).addTo(routeLayerRef.current);
    }

    mapInstanceRef.current.setView([position.latitude, position.longitude], 13);
  }, [position, drivers, incomingRide, user.id]);

  useEffect(() => {
    if (!online) return;

    const intervalId = setInterval(() => {
      navigator.geolocation.getCurrentPosition((geo) => {
        const nextPosition = { latitude: geo.coords.latitude, longitude: geo.coords.longitude };
        setPosition(nextPosition);
        socket.emit('driver-location', nextPosition);
        axios.post(`${API_URL}/api/drivers/location`, nextPosition, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
      });
    }, 3000);

    return () => clearInterval(intervalId);
  }, [online, socket]);

  const loadHistory = async () => {
    const response = await axios.get(`${API_URL}/api/rides/history`, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
    setHistory(response.data.rides);
  };

  const toggleOnlineStatus = async () => {
    const nextState = !online;
    setOnline(nextState);
    await axios.post(`${API_URL}/api/drivers/status`, { online: nextState }, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
    socket.emit('driver-status', { online: nextState, latitude: position.latitude, longitude: position.longitude });
    setStatusMessage(nextState ? 'You are online' : 'You are offline');
  };

  const acceptRide = async () => {
    if (!incomingRide) return;
    await axios.post(`${API_URL}/api/rides/${incomingRide.rideId}/accept`, {}, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
    socket.emit('ride-accept', { rideId: incomingRide.rideId });
    setStatusMessage('Ride accepted');
    setIncomingRide(null);
  };

  const completeRide = async () => {
    if (!incomingRide) return;
    await axios.post(`${API_URL}/api/rides/${incomingRide.rideId}/complete`, {}, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
    setStatusMessage('Ride completed');
    setIncomingRide(null);
  };

  return (
    <div className="app-shell">
      <header className="toolbar">
        <div>
          <h2>Driver Dashboard</h2>
          <p>Hi {user.name}</p>
        </div>
        <button onClick={() => { localStorage.removeItem('token'); onLogout(); }}>Logout</button>
      </header>

      <div className="dashboard-grid">
        <div className="card map-card">
          <div className="card-title-row">
            <h3>Live Map</h3>
            <button onClick={toggleOnlineStatus}>{online ? 'Go offline' : 'Go online'}</button>
          </div>
          <div ref={mapRef} className="map-container" />
        </div>

        <div className="stack">
          <div className="card">
            <h3>Availability</h3>
            <p>{online ? 'Online and accepting rides' : 'Offline'}</p>
            <p>{statusMessage}</p>
          </div>

          <div className="card">
            <h3>Incoming ride</h3>
            {incomingRide ? (
              <>
                <p>Pickup: {incomingRide.pickup.lat.toFixed(3)}, {incomingRide.pickup.lng.toFixed(3)}</p>
                <p>Fare: ₹{incomingRide.fare}</p>
                <div className="button-row">
                  <button onClick={acceptRide}>Accept</button>
                  <button onClick={completeRide}>Complete</button>
                </div>
              </>
            ) : <p>No current requests.</p>}
          </div>

          <div className="card">
            <h3>Ride history</h3>
            {history.length === 0 ? <p>No rides completed</p> : history.map((item) => <div key={item.id} className="history-item">Ride #{item.id} • {item.status} • ₹{item.fare}</div>)}
          </div>
        </div>
      </div>

      <div className="dashboard-footer">
        <div className="profile-pill">
          <strong>{user.name}</strong>
          <span>{user.email}</span>
        </div>
        <button className="secondary">Profile</button>
        <span className="footer-credit">Made by Rishikesh</span>
      </div>
    </div>
  );
}

export default DriverDashboard;
