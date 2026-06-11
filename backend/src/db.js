import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const { Pool } = pg;

function createRealPool() {
  return new Pool({
    connectionString: process.env.DB_URL || 'postgresql://postgres:postgres@localhost:5432/rapido'
  });
}

class InMemoryPool {
  constructor() {
    this.users = [];
    this.rides = [];
    this.userId = 1;
    this.rideId = 1;
  }

  async query(text, params = []) {
    const normalized = text.trim().replace(/\s+/g, ' ');

    if (normalized.startsWith('CREATE TABLE')) {
      return { rows: [], rowCount: 0 };
    }

    if (normalized === 'SELECT 1') {
      return { rows: [{ ok: true }], rowCount: 1 };
    }

    if (normalized.includes('INSERT INTO users')) {
      if (this.users.some((entry) => entry.email === params[1])) {
        const error = new Error('Duplicate email');
        error.code = '23505';
        throw error;
      }

      const passwordHash = params[2];
      const user = {
        id: this.userId++,
        name: params[0],
        email: params[1],
        password_hash: passwordHash,
        role: params[3],
        phone: params[4],
        rating: 5.0,
        is_online: false,
        latitude: null,
        longitude: null,
        created_at: new Date().toISOString()
      };
      this.users.push(user);
      return {
        rows: [{
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          phone: user.phone,
          rating: user.rating,
          is_online: user.is_online
        }],
        rowCount: 1
      };
    }

    if (normalized.includes('SELECT * FROM users WHERE email = $1')) {
      const user = this.users.find((entry) => entry.email === params[0]);
      return { rows: user ? [user] : [], rowCount: user ? 1 : 0 };
    }

    if (normalized.includes('SELECT id, name, email, role, phone, rating, is_online FROM users WHERE id = $1')) {
      const user = this.users.find((entry) => entry.id === params[0]);
      return { rows: user ? [{ id: user.id, name: user.name, email: user.email, role: user.role, phone: user.phone, rating: user.rating, is_online: user.is_online }] : [], rowCount: user ? 1 : 0 };
    }

    if (normalized.includes('INSERT INTO rides')) {
      const ride = {
        id: this.rideId++,
        customer_id: params[0],
        driver_id: null,
        pickup_lat: params[1],
        pickup_lng: params[2],
        dropoff_lat: params[3],
        dropoff_lng: params[4],
        pickup_address: params[5],
        dropoff_address: params[6],
        distance_km: params[7],
        fare: params[8],
        status: params[9],
        rating: null,
        created_at: new Date().toISOString()
      };
      this.rides.push(ride);
      return { rows: [ride], rowCount: 1 };
    }

    if (normalized.includes('SELECT * FROM rides WHERE customer_id = $1')) {
      const rides = this.rides.filter((entry) => entry.customer_id === params[0]).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      return { rows: rides, rowCount: rides.length };
    }

    if (normalized.includes('SELECT * FROM rides WHERE driver_id = $1')) {
      const rides = this.rides.filter((entry) => entry.driver_id === params[0]).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      return { rows: rides, rowCount: rides.length };
    }

    if (normalized.includes('UPDATE rides SET status = $1 WHERE id = $2')) {
      const ride = this.rides.find((entry) => entry.id === params[1]);
      if (!ride) {
        return { rows: [], rowCount: 0 };
      }
      ride.status = params[0];
      return { rows: [ride], rowCount: 1 };
    }

    if (normalized.includes('UPDATE rides SET driver_id = $1, status = $2 WHERE id = $3')) {
      const ride = this.rides.find((entry) => entry.id === params[2]);
      if (!ride) {
        return { rows: [], rowCount: 0 };
      }
      ride.driver_id = params[0];
      ride.status = params[1];
      return { rows: [ride], rowCount: 1 };
    }

    if (normalized.includes('UPDATE rides SET rating = $1 WHERE id = $2')) {
      const ride = this.rides.find((entry) => entry.id === params[1]);
      if (!ride) {
        return { rows: [], rowCount: 0 };
      }
      ride.rating = params[0];
      return { rows: [ride], rowCount: 1 };
    }

    if (normalized.includes('UPDATE users SET is_online = $1 WHERE id = $2')) {
      const user = this.users.find((entry) => entry.id === params[1]);
      if (!user) {
        return { rows: [], rowCount: 0 };
      }
      user.is_online = params[0];
      return { rows: [user], rowCount: 1 };
    }

    if (normalized.includes('UPDATE users SET latitude = $1, longitude = $2 WHERE id = $3')) {
      const user = this.users.find((entry) => entry.id === params[2]);
      if (!user) {
        return { rows: [], rowCount: 0 };
      }
      user.latitude = params[0];
      user.longitude = params[1];
      return { rows: [user], rowCount: 1 };
    }

    if (normalized.includes('UPDATE users SET rating = (SELECT AVG(rating) FROM rides WHERE driver_id = $1) WHERE id = $1')) {
      const user = this.users.find((entry) => entry.id === params[0]);
      if (!user) {
        return { rows: [], rowCount: 0 };
      }
      const driverRides = this.rides.filter((entry) => entry.driver_id === params[0] && entry.rating !== null);
      const average = driverRides.length > 0 ? driverRides.reduce((total, ride) => total + Number(ride.rating), 0) / driverRides.length : 5.0;
      user.rating = Number(average.toFixed(2));
      return { rows: [user], rowCount: 1 };
    }

    if (normalized.includes('SELECT id, name, latitude, longitude, rating, is_online FROM users WHERE role = $1 AND is_online = TRUE')) {
      const drivers = this.users.filter((entry) => entry.role === params[0] && entry.is_online).map((entry) => ({ id: entry.id, name: entry.name, latitude: entry.latitude, longitude: entry.longitude, rating: entry.rating, is_online: entry.is_online }));
      return { rows: drivers, rowCount: drivers.length };
    }

    throw new Error(`Unsupported query in memory DB: ${normalized}`);
  }

  async end() {
    return undefined;
  }
}

export let pool = createRealPool();

export async function initDb() {
  const schema = await import('node:fs/promises').then((fs) => fs.readFile('src/schema.sql', 'utf8'));
  await pool.query(schema);
}

export async function waitForDb(maxAttempts = 10, delayMs = 3000) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await pool.query('SELECT 1');
      await initDb();
      return;
    } catch (error) {
      if (attempt === maxAttempts) {
        console.warn('PostgreSQL unavailable, falling back to in-memory database.');
        pool = new InMemoryPool();
        await initDb();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}
