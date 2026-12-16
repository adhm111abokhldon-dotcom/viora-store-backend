# Render + Neon Deployment

This document covers deploying the Viora Store NestJS backend on [Render](https://render.com) using [Neon PostgreSQL](https://neon.tech).

## 1. Provision the database

1. Create a project in [Neon](https://neon.tech).
2. Create a database (e.g. `viora`) and a role with a password.
3. From the Neon dashboard connection details, copy **Host**, **Port**, **User name**, **Password**, and **Database name**.
4. Restore your populated PostgreSQL backup into this database. The backend must **not** create or alter the schema on startup.

## 2. Configure Render environment variables

In the Render dashboard, add the following environment variables to the backend service. Values marked `<placeholder>` must be replaced with real values; never commit them.

| Variable | Example | Notes |
|---|---|---|
| `NODE_ENV` | `production` | |
| `PORT` | `4000` | Render sets this automatically; the app falls back to `4000`. |
| `CORS_ORIGINS` | `https://viora-store-frontend.onrender.com` | Comma-separated allowed origins. |
| `DB_HOST` | `ep-xxx.aws.neon.tech` | Neon host. |
| `DB_PORT` | `5432` | Neon port. |
| `DB_USERNAME` | `my_db_user` | |
| `DB_PASSWORD` | `<secret>` | |
| `DB_DATABASE` | `viora` | |
| `CLOUDINARY_CLOUD_NAME` | `<secret>` | |
| `CLOUDINARY_API_KEY` | `<secret>` | |
| `CLOUDINARY_API_SECRET` | `<secret>` | |
| `WINDSOR_API_KEY` | `<secret>` | |
| `WINDSOR_FACEBOOK_ACCOUNT_ID` | `<secret>` | |
| `WINDSOR_SYNC_START_DATE` | `2026-01-01` | |
| `WINDSOR_AED_TO_USD_RATE` | `3.67` | |

See `.env.example` for the full list of placeholders.

## 3. Build and start commands

Use these Render settings for the backend service:

- **Build command:** `npm ci && npm run build`
- **Start command:** `npm run start:prod`
- **Runtime:** Node

`npm run build` runs `nest build` into `dist/`. `npm run start:prod` runs `node dist/main`.

The app binds to `0.0.0.0` and listens on `process.env.PORT || 4000` (see `src/main.ts`).

## 4. Database schema — no automatic changes on startup

The application intentionally performs **zero automatic schema changes** on startup:

- `synchronize: false` — entities are never synced to the database.
- `migrationsRun: false` — migrations are never applied automatically.
- `installExtensions: false` — no PostgreSQL extensions are installed.
- `dropSchema: false` — the schema is never dropped.

The restored Neon database already contains tables and real business data. Its `migrations` history table has zero records, so migrations must **not** be replayed against it.

## 5. Running migrations (administrative, explicit only)

Migrations are a separate, manual administrative operation. They are never part of deployment.

To review pending migrations against a target database:

```sh
npm run build
npx typeorm migration:show -d dist/database/data-source.js
```

To apply migrations (only after auditing them and backing up the database):

```sh
npm run migration:run
```

This builds the app and runs `typeorm migration:run` against the database configured by `DB_HOST`/`DB_PORT`/`DB_USERNAME`/`DB_PASSWORD`/`DB_DATABASE`.

Do not run migrations as part of the Render build or start command.

## 6. SSL

Neon requires TLS. The TypeORM config uses `ssl: { rejectUnauthorized: true }` for every non-local host, so connections to Neon are encrypted and the server certificate is verified (see `src/database/config.ts`).
