import { useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import L from 'leaflet';
import { io } from 'socket.io-client';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

function CustomerDashboard({ user, onLogout }) {
  const [pickup, setPickup] = useState({ lat: 12.9716, lng: 77.5946 });
  const [dropoff, setDropoff] = useState({ lat: 12.9608, lng: 77.6387 });
  const [selecting, setSelecting] = useState('pickup');
  const [estimate, setEstimate] = useState(null);
  const [ride, setRide] = useState(null);
  const [history, setHistory] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [statusMessage, setStatusMessage] = useState('');
  const mapRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const markerLayerRef = useRef(null);
  const routeLayerRef = useRef(null);
  const selectingRef = useRef(selecting);

  const socket = useMemo(() => io(API_URL, { auth: { token: localStorage.getItem('token') } }), []);

  useEffect(() => {
    if (!mapRef.current || mapInstanceRef.current) return;

    const map = L.map(mapRef.current).setView([pickup.lat, pickup.lng], 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map);

    markerLayerRef.current = L.layerGroup().addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;

    map.on('click', (event) => {
      if (selectingRef.current === 'pickup') {
        setPickup({ lat: event.latlng.lat, lng: event.latlng.lng });
      } else {
        setDropoff({ lat: event.latlng.lat, lng: event.latlng.lng });
      }
      setSelecting('pickup');
    });

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      markerLayerRef.current = null;
      routeLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    socket.on('driver-locations-update', (payload) => setDrivers(payload));
    socket.on('ride-status', (payload) => {
      setStatusMessage(`Ride ${payload.status}`);
      setRide((current) => current ? { ...current, status: payload.status, driverId: payload.driverId || current.driverId } : current);
    });

    return () => socket.disconnect();
  }, [socket]);

  useEffect(() => {
    selectingRef.current = selecting;
  }, [selecting]);

  useEffect(() => {
    loadHistory();
    fetchEstimate();
  }, []);

  useEffect(() => {
    fetchEstimate();
  }, [pickup.lat, pickup.lng, dropoff.lat, dropoff.lng]);

  useEffect(() => {
    if (!mapInstanceRef.current || !markerLayerRef.current || !routeLayerRef.current) return;

    markerLayerRef.current.clearLayers();
    routeLayerRef.current.clearLayers();

    L.marker([pickup.lat, pickup.lng]).addTo(markerLayerRef.current).bindPopup('Pickup');
    L.marker([dropoff.lat, dropoff.lng]).addTo(markerLayerRef.current).bindPopup('Destination');
    drivers.forEach((driver) => {
      L.marker([driver.latitude, driver.longitude]).addTo(markerLayerRef.current).bindPopup(driver.name);
    });

    L.polyline([[pickup.lat, pickup.lng], [dropoff.lat, dropoff.lng]], { color: '#2563eb' }).addTo(routeLayerRef.current);
    mapInstanceRef.current.setView([pickup.lat, pickup.lng], 13);
  }, [pickup, dropoff, drivers]);

  const loadHistory = async () => {
    const response = await axios.get(`${API_URL}/api/rides/history`, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
    setHistory(response.data.rides);
  };

  const fetchEstimate = async () => {
    const response = await axios.post(`${API_URL}/api/rides/estimate`, {
      pickupLat: pickup.lat,
      pickupLng: pickup.lng,
      dropoffLat: dropoff.lat,
      dropoffLng: dropoff.lng
    });
    setEstimate(response.data);
  };

  const handleSelectLocation = (lat, lng) => {
    if (selecting === 'pickup') {
      setPickup({ lat, lng });
    } else {
      setDropoff({ lat, lng });
    }
    setSelecting('pickup');
    fetchEstimate();
  };

  const requestRide = async () => {
    try {
      const response = await axios.post(`${API_URL}/api/rides/request`, {
        pickupLat: pickup.lat,
        pickupLng: pickup.lng,
        dropoffLat: dropoff.lat,
        dropoffLng: dropoff.lng,
        pickupAddress: 'Pickup',
        dropoffAddress: 'Destination'
      }, {
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
      });
      setRide({ id: response.data.rideId, status: response.data.status });
      setStatusMessage(response.data.message || 'Searching for the nearest drivers...');
    } catch (error) {
      const message = error.response?.data?.message || error.response?.data?.error || 'Unable to request ride';
      setStatusMessage(message);
    }
  };

  return (
    <div className="app-shell">
      <header className="toolbar">
        <div>
          <h2>Customer Dashboard</h2>
          <p>Hi {user.name}</p>
        </div>
        <button onClick={() => { localStorage.removeItem('token'); onLogout(); }}>Logout</button>
      </header>

      <div className="dashboard-grid">
        <div className="card map-card">
          <div className="card-title-row">
            <h3>Map</h3>
            <div className="button-row">
              <button onClick={() => setSelecting('pickup')}>Set pickup</button>
              <button onClick={() => setSelecting('dropoff')}>Set destination</button>
            </div>
          </div>
          <div ref={mapRef} className="map-container" />
        </div>

        <div className="stack">
          <div className="card">
            <h3>Trip details</h3>
            <p><strong>Pickup:</strong> {pickup.lat.toFixed(4)}, {pickup.lng.toFixed(4)}</p>
            <p><strong>Destination:</strong> {dropoff.lat.toFixed(4)}, {dropoff.lng.toFixed(4)}</p>
            {estimate && <p><strong>Estimated distance:</strong> {estimate.distanceKm} km</p>}
            {estimate && <p><strong>Estimated fare:</strong> ₹{estimate.fare}</p>}
            <button onClick={requestRide}>Request ride</button>
          </div>

          <div className="card">
            <h3>Ride status</h3>
            {ride ? <p>Ride #{ride.id} — {ride.status}</p> : <p>No active ride</p>}
            <p>{statusMessage}</p>
          </div>

          <div className="card">
            <h3>Ride history</h3>
            {history.length === 0 ? <p>No rides yet.</p> : history.slice(0, 5).map((item) => <div key={item.id} className="history-item">Ride #{item.id} • {item.status} • ₹{item.fare}</div>)}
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

export default CustomerDashboard;
