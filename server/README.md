# @telcoinpoker/server

Fastify API for sign-in (SIWE), profiles and stats. Design: `docs/PLAN.md`.

## Run

Copy `.env.example` values into your environment (the server does not load a `.env` file by itself).

- `npm run dev` / `npm run start`: migrate, then listen on `HOST:PORT`.
- `npm run start:prod`: the same for a container, in one Node process. Needs `packages/shared` built first (`npm run build -w @telcoinpoker/shared`).
- `npm run seed`: fill an empty database with deterministic synthetic players and hands (refused when NODE_ENV=production).
- `npm run e2e:start`: in-memory PGlite, migrate, seed, serve, all in one process (for Playwright).
- `npm run typecheck`, `npm test`. Set `TEST_DATABASE_URL` to also run the Postgres concurrency test.

CORS allows exactly `WEB_ORIGIN`, with credentials, so the web app may call this server directly or proxy `/api` to it (the CSRF guard requires `Origin` to equal `WEB_ORIGIN`).
Probes: `GET /healthz` (the process is up) and `GET /readyz` (503 when the database does not answer or a table is halted).
`country` is self-declared and display-only; never use it for geo-blocking, KYC or eligibility.
