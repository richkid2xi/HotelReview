# Running Revanta locally

This project has three parts. Start them in this order.

## Ports

| Part | Port | Command |
| --- | --- | --- |
| Local Postgres | 55433 | `cd server && pnpm run db:local` |
| API server | 3001 | `cd server && pnpm run dev` |
| Frontend (Vite) | 8443 | `pnpm run dev` |

## Start all servers

Open three terminals in the project root.

Terminal 1 - database:

```bash
cd server
pnpm run db:local
```

This starts an embedded Postgres on port 55433 and applies migrations. Data is saved in `server/.local-pg` between runs. If Postgres is already running, the command prints the connection info and exits with code 0.

Terminal 2 - API server:

```bash
cd server
PORT=3001 pnpm run dev
```

The API listens on `http://127.0.0.1:3001`. It reads the root `.env` file. Health check: `http://127.0.0.1:3001/api/health`.

Terminal 3 - frontend:

```bash
pnpm run dev
```

The app opens at `http://localhost:8443`.

## Stop all servers

- Terminal 1: press `Ctrl+C`. Postgres stops. (If it said "already running", the database keeps running on its own process; stop it with the command below.)
- Terminal 2: press `Ctrl+C`.
- Terminal 3: press `Ctrl+C`.

Force stop by port (Git Bash / Windows):

```bash
# Postgres (port 55433)
for pid in $(netstat -ano | grep ':55433' | grep LISTENING | awk '{print $NF}' | sort -u); do taskkill //PID $pid //F; done

# API (port 3001)
for pid in $(netstat -ano | grep ':3001' | grep LISTENING | awk '{print $NF}' | sort -u); do taskkill //PID $pid //F; done

# Frontend (port 8443)
for pid in $(netstat -ano | grep ':8443' | grep LISTENING | awk '{print $NF}' | sort -u); do taskkill //PID $pid //F; done
```

## Useful URLs

- App: http://localhost:8443
- API health: http://127.0.0.1:3001/api/health
- Swagger UI: http://127.0.0.1:3001/api/docs
- Docs: http://127.0.0.1:3001/docs

## Test login

- Email: `ricardelikem31@gmail.com`
- Password: `12345678`

## Clean restart of the database

Stop Postgres, delete the data folder, then start again:

```bash
rm -rf server/.local-pg
cd server
pnpm run db:local
```

## Notes

- The root `.env` holds all secrets. The server reads it first; `server/.env` overrides it.
- `VITE_API_BASE_URL` must include `/api` (for example `http://localhost:3001/api`).
- Twilio is left blank, so SMS is skipped.
- Paystack uses test keys locally.
"