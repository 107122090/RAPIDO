# Mini Rapido Clone

A complete localhost-only ride-hailing demo built with React + Vite, Node + Express, PostgreSQL, Socket.IO, JWT, and Leaflet.

## Features
- Customer registration and login
- Driver registration and login
- Map-based pickup and destination selection
- Estimated fare calculation
- Nearest-driver matching within a 5 km radius
- Driver live GPS updates every 3 seconds
- Ride acceptance and completion flow
- Ride history and driver ratings
- Real-time ride status updates

## Project structure
- frontend/: Vite + React client
- backend/: Express + Socket.IO API server
- docker-compose.yml: local PostgreSQL container

## Setup
1. Install dependencies:
   - npm install --prefix frontend
   - npm install --prefix backend
2. Start PostgreSQL locally:
   - docker compose up -d
3. Create the database if needed:
   - docker exec -it rapido-postgres psql -U postgres -d postgres -c "CREATE DATABASE rapido;"
4. Update backend/.env if needed.
5. Start the backend:
   - npm run dev:backend
6. Start the frontend:
   - npm run dev:frontend
7. Open http://localhost:3000

## Default credentials
- Register a driver and a customer account from the UI.
- For a quick demo, create one account as a driver and another as a customer.

## Notes
- The matching logic uses the Haversine formula and sends requests to online drivers within 5 km.
- Socket.IO is used for real-time ride requests and live driver tracking.
- The app uses PostgreSQL and will connect to the URL from backend/.env.
