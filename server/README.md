# @telcoinpoker/server

Fastify API for sign-in (SIWE), profiles and stats. Design: `docs/PLAN.md`.

## Run

Copy `.env.example` values into your environment (the server does not load a `.env` file by itself).

- `npm run dev` / `npm run start`: migrate, then listen on `HOST:PORT`.
- `npm run seed`: fill an empty database with deterministic synthetic players and hands (refused when NODE_ENV=production).
- `npm run e2e:start`: in-memory PGlite, migrate, seed, serve, all in one process (for Playwright).
- `npm run typecheck`, `npm test`. Set `TEST_DATABASE_URL` to also run the Postgres concurrency test.

The API has no CORS: the web app must proxy `/api` to this server (the CSRF guard requires `Origin` to equal `WEB_ORIGIN`).
`country` is self-declared and display-only; never use it for geo-blocking, KYC or eligibility.
