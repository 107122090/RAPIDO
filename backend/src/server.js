import express from 'express';
import http from 'node:http';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import { Server } from 'socket.io';
import { pool, waitForDb } from './db.js';

dotenv.config();

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: ['http://localhost:3000', 'http://127.0.0.1:3000'],
    methods: ['GET', 'POST']
  }
});

const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET || 'mini-rapido-secret';

app.use(cors({ origin: ['http://localhost:3000', 'http://127.0.0.1:3000'] }));
app.use(express.json());

const onlineDrivers = new Map();
const pendingRides = new Map();

function generateToken(user) {
  return jwt.sign({ id: user.id, role: user.role, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
}

function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization;
  const token = authHeader?.split(' ')[1];
  if (!token) {
    return res.status(401).json({ error: 'Missing token' });
  }

  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (error) {
    return res.status(403).json({ error: 'Invalid token' });
  }
}

function haversineDistance(lat1, lon1, lat2, lon2) {
  const toRad = (value) => (value * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function calculateFare(distanceKm) {
  return Number((30 + distanceKm * 12).toFixed(2));
}

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'mini-rapido-backend' });
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password, role, phone } = req.body;
    const passwordHash = await bcrypt.hash(password, 10);
    const result = await pool.query(
      'INSERT INTO users (name, email, password_hash, role, phone) VALUES ($1, $2, $3, $4, $5) RETURNING id, name, email, role, phone, rating, is_online',
      [name, email, passwordHash, role, phone || null]
    );
    const user = result.rows[0];
    res.status(201).json({ user, token: generateToken(user) });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ error: 'Email already exists' });
    }
    res.status(500).json({ error: 'Registration failed' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const result = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    const user = result.rows[0];
    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const safeUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      phone: user.phone,
      rating: user.rating,
      is_online: user.is_online
    };

    res.json({ user: safeUser, token: generateToken(safeUser) });
  } catch (error) {
    res.status(500).json({ error: 'Login failed' });
  }
});

app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT id, name, email, role, phone, rating, is_online FROM users WHERE id = $1', [req.user.id]);
    res.json({ user: result.rows[0] });
  } catch (error) {
    res.status(500).json({ error: 'Unable to fetch user' });
  }
});

app.post('/api/rides/estimate', (req, res) => {
  const { pickupLat, pickupLng, dropoffLat, dropoffLng } = req.body;
  const distanceKm = haversineDistance(pickupLat, pickupLng, dropoffLat, dropoffLng);
  res.json({ distanceKm: Number(distanceKm.toFixed(2)), fare: calculateFare(distanceKm) });
});

app.post('/api/rides/request', authenticateToken, async (req, res) => {
  if (req.user.role !== 'customer') {
    return res.status(403).json({ error: 'Only customers can request rides' });
  }

  try {
    const { pickupLat, pickupLng, dropoffLat, dropoffLng, pickupAddress, dropoffAddress } = req.body;
    const distanceKm = haversineDistance(pickupLat, pickupLng, dropoffLat, dropoffLng);
    const fare = calculateFare(distanceKm);
    const rideResult = await pool.query(
      'INSERT INTO rides (customer_id, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, pickup_address, dropoff_address, distance_km, fare, status) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *',
      [req.user.id, pickupLat, pickupLng, dropoffLat, dropoffLng, pickupAddress || null, dropoffAddress || null, distanceKm, fare, 'requested']
    );

    const ride = rideResult.rows[0];
    const nearbyDrivers = Array.from(onlineDrivers.values()).filter((driver) => {
      const distance = haversineDistance(pickupLat, pickupLng, driver.latitude, driver.longitude);
      return distance <= 5;
    }).sort((a, b) => haversineDistance(pickupLat, pickupLng, a.latitude, a.longitude) - haversineDistance(pickupLat, pickupLng, b.latitude, b.longitude));

    if (nearbyDrivers.length === 0) {
      await pool.query('UPDATE rides SET status = $1 WHERE id = $2', ['no_driver', ride.id]);
      io.to(`customer:${req.user.id}`).emit('ride-status', { rideId: ride.id, status: 'no_driver' });
      return res.status(202).json({ message: 'No drivers available nearby right now', rideId: ride.id, status: 'no_driver' });
    }

    const pending = {
      ride,
      drivers: nearbyDrivers.map((driver) => driver.userId),
      currentDriverId: null,
      timeout: setTimeout(async () => {
        if (pendingRides.has(ride.id)) {
          await pool.query('UPDATE rides SET status = $1 WHERE id = $2', ['no_driver', ride.id]);
          pendingRides.delete(ride.id);
          io.to(`customer:${req.user.id}`).emit('ride-status', { rideId: ride.id, status: 'no_driver' });
        }
      }, 20000)
    };

    pendingRides.set(ride.id, pending);

    nearbyDrivers.forEach((driver) => {
      io.to(`driver:${driver.userId}`).emit('ride-request', {
        rideId: ride.id,
        customerId: req.user.id,
        pickup: { lat: pickupLat, lng: pickupLng },
        dropoff: { lat: dropoffLat, lng: dropoffLng },
        pickupAddress,
        dropoffAddress,
        distanceKm: Number(distanceKm.toFixed(2)),
        fare
      });
    });

    io.to(`customer:${req.user.id}`).emit('ride-status', { rideId: ride.id, status: 'requested' });
    res.status(202).json({ message: 'Ride request sent', rideId: ride.id, status: 'requested' });
  } catch (error) {
    res.status(500).json({ error: 'Unable to create ride request' });
  }
});

app.get('/api/rides/history', authenticateToken, async (req, res) => {
  try {
    const query = req.user.role === 'driver'
      ? 'SELECT * FROM rides WHERE driver_id = $1 ORDER BY created_at DESC'
      : 'SELECT * FROM rides WHERE customer_id = $1 ORDER BY created_at DESC';
    const result = await pool.query(query, [req.user.id]);
    res.json({ rides: result.rows });
  } catch (error) {
    res.status(500).json({ error: 'Unable to fetch ride history' });
  }
});

app.post('/api/rides/:id/accept', authenticateToken, async (req, res) => {
  if (req.user.role !== 'driver') {
    return res.status(403).json({ error: 'Only drivers can accept rides' });
  }

  const pending = pendingRides.get(Number(req.params.id));
  if (!pending) {
    return res.status(404).json({ error: 'Ride request no longer active' });
  }

  if (pending.currentDriverId) {
    return res.status(409).json({ error: 'Ride already assigned' });
  }

  try {
    pending.currentDriverId = req.user.id;
    clearTimeout(pending.timeout);
    await pool.query('UPDATE rides SET driver_id = $1, status = $2 WHERE id = $3', [req.user.id, 'accepted', pending.ride.id]);
    pendingRides.delete(pending.ride.id);

    const updatedRide = { ...pending.ride, driver_id: req.user.id, status: 'accepted' };
    io.to(`customer:${updatedRide.customer_id}`).emit('ride-status', { rideId: updatedRide.id, status: 'accepted', driverId: req.user.id });
    io.to(`driver:${req.user.id}`).emit('ride-status', { rideId: updatedRide.id, status: 'accepted', driverId: req.user.id });
    res.json({ message: 'Ride accepted', ride: updatedRide });
  } catch (error) {
    res.status(500).json({ error: 'Unable to accept ride' });
  }
});

app.post('/api/rides/:id/complete', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('UPDATE rides SET status = $1 WHERE id = $2 RETURNING *', ['completed', req.params.id]);
    const ride = result.rows[0];
    io.to(`customer:${ride.customer_id}`).emit('ride-status', { rideId: ride.id, status: 'completed' });
    io.to(`driver:${ride.driver_id}`).emit('ride-status', { rideId: ride.id, status: 'completed' });
    res.json({ ride });
  } catch (error) {
    res.status(500).json({ error: 'Unable to complete ride' });
  }
});

app.post('/api/rides/:id/rate', authenticateToken, async (req, res) => {
  try {
    const { rating } = req.body;
    const result = await pool.query('UPDATE rides SET rating = $1 WHERE id = $2 RETURNING *', [rating, req.params.id]);
    const ride = result.rows[0];
    await pool.query('UPDATE users SET rating = (SELECT AVG(rating) FROM rides WHERE driver_id = $1) WHERE id = $1', [ride.driver_id]);
    res.json({ ride });
  } catch (error) {
    res.status(500).json({ error: 'Unable to rate ride' });
  }
});

app.post('/api/drivers/status', authenticateToken, async (req, res) => {
  if (req.user.role !== 'driver') {
    return res.status(403).json({ error: 'Only drivers can toggle online status' });
  }

  const { online } = req.body;
  await pool.query('UPDATE users SET is_online = $1 WHERE id = $2', [online, req.user.id]);
  if (!online) {
    onlineDrivers.delete(req.user.id);
  }

  io.emit('driver-status-update', { userId: req.user.id, online });
  res.json({ online });
});

app.post('/api/drivers/location', authenticateToken, async (req, res) => {
  if (req.user.role !== 'driver') {
    return res.status(403).json({ error: 'Only drivers can share location' });
  }

  const { latitude, longitude } = req.body;
  await pool.query('UPDATE users SET latitude = $1, longitude = $2 WHERE id = $3', [latitude, longitude, req.user.id]);
  onlineDrivers.set(req.user.id, { userId: req.user.id, latitude, longitude, name: req.user.email });
  io.emit('driver-locations-update', Array.from(onlineDrivers.values()));
  res.json({ success: true });
});

app.get('/api/drivers/online', async (_req, res) => {
  const result = await pool.query('SELECT id, name, latitude, longitude, rating, is_online FROM users WHERE role = $1 AND is_online = TRUE', ['driver']);
  res.json({ drivers: result.rows });
});

io.use((socket, next) => {
  const token = socket.handshake.auth.token;
  if (!token) {
    return next(new Error('Missing token'));
  }
  try {
    socket.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (error) {
    next(new Error('Invalid token'));
  }
});

io.on('connection', (socket) => {
  const user = socket.user;
  socket.join(`user:${user.id}`);
  if (user.role === 'driver') {
    socket.join(`driver:${user.id}`);
  } else {
    socket.join(`customer:${user.id}`);
  }

  socket.on('driver-location', (payload) => {
    if (user.role !== 'driver') return;
    onlineDrivers.set(user.id, { userId: user.id, latitude: payload.latitude, longitude: payload.longitude, name: user.email });
    io.emit('driver-locations-update', Array.from(onlineDrivers.values()));
  });

  socket.on('driver-status', (payload) => {
    if (user.role !== 'driver') return;
    if (payload.online) {
      onlineDrivers.set(user.id, { userId: user.id, latitude: payload.latitude || 0, longitude: payload.longitude || 0, name: user.email });
    } else {
      onlineDrivers.delete(user.id);
    }
    io.emit('driver-status-update', { userId: user.id, online: payload.online });
  });

  socket.on('ride-accept', async (payload) => {
    if (user.role !== 'driver') return;
    const pending = pendingRides.get(Number(payload.rideId));
    if (!pending || pending.currentDriverId) return;

    pending.currentDriverId = user.id;
    clearTimeout(pending.timeout);
    await pool.query('UPDATE rides SET driver_id = $1, status = $2 WHERE id = $3', [user.id, 'accepted', pending.ride.id]);
    pendingRides.delete(pending.ride.id);
    io.to(`customer:${pending.ride.customer_id}`).emit('ride-status', { rideId: pending.ride.id, status: 'accepted', driverId: user.id });
    io.to(`driver:${user.id}`).emit('ride-status', { rideId: pending.ride.id, status: 'accepted', driverId: user.id });
  });

  socket.on('disconnect', () => {
    if (user.role === 'driver') {
      onlineDrivers.delete(user.id);
      io.emit('driver-status-update', { userId: user.id, online: false });
    }
  });
});

server.listen(PORT, async () => {
  try {
    await waitForDb();
    console.log(`Server listening on http://localhost:${PORT}`);
  } catch (error) {
    console.error('Database is unavailable. Start PostgreSQL and retry.');
    console.error(error.message);
  }
});
