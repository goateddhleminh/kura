# VaultKey — Zero-Knowledge Password Manager

**VaultKey** is an open, self-hostable, zero-knowledge password manager running as a **Windows desktop application** (`.exe` / `.msi` installer via Tauri v2) and a **React + TypeScript + Vite web app**, sharing one monorepo codebase and a hardened **Node.js + Fastify + Prisma + PostgreSQL / Supabase** backend.

All vault secrets—item titles, URLs, usernames, passwords, notes, payment cards, identities, Wi-Fi keys, software licenses, TOTP secrets, custom fields, folder names, and tag names—are encrypted client-side before leaving your device.

> **Security Notice:** VaultKey uses standard audited cryptographic primitives, **but has not yet undergone an independent third-party cryptographic and application security audit.** Do not deploy to public production or rely on it as your sole store for critical credentials until an independent audit is completed. See [`docs/SECURITY.md`](docs/SECURITY.md).

---

## Architecture Overview

VaultKey uses a `pnpm` + Turborepo monorepo:

```text
vaultkey/
├── packages/
│   ├── core/          # @vaultkey/core: Argon2id/HKDF/XChaCha20-Poly1305/AES-256-GCM,
│   │                  # zod schemas, LWW+conflict sync, generator, TOTP, import/export
│   └── ui/            # @vaultkey/ui: shared React 19 + Tailwind + Radix UI + EN/VI i18n
├── apps/
│   ├── server/        # @vaultkey/server: Fastify REST /api/v1, Prisma ORM, PostgreSQL, OpenAPI
│   ├── web/           # @vaultkey/web: Vite SPA + IndexedDB ciphertext cache + Playwright E2E
│   └── desktop/       # desktop: Tauri v2 (Rust) + SQLite ciphertext cache + Windows Hello/DPAPI
├── scripts/
│   └── seed.ts        # Idempotent synthetic demo data seeder
└── docs/
    └── SECURITY.md    # Threat model, Mermaid key hierarchy, zero-knowledge boundaries
```

### Key Capabilities

- **Design System (`Refined Native Vault`):** Clean neutral-slate 3-pane master-detail UI with hairline-ruled secret ledgers, character-class color-coded password reveal, circular TOTP countdown ring, keyboard shortcuts (`Ctrl+K`, `Ctrl+N`, `Ctrl+C`, `Ctrl+L`), light + dark themes, and English + Vietnamese (`en`/`vi`) localization. See [`DESIGN.md`](DESIGN.md).
- **Zero-Knowledge Cryptography:** Argon2id (`>= 64 MiB`, `t >= 3`, `p = 1`) -> 512-bit IKM -> HKDF-SHA256 split (`MasterKey` + `AuthKey`), 256-bit `VaultKey` using XChaCha20-Poly1305 (with AES-256-GCM support), and Crockford Base32 128-bit Recovery Key Emergency Kit PDF.
- **Database & Managed Supabase Support:** Works out-of-the-box with local PostgreSQL, Docker Compose, or **Supabase PostgreSQL** (PgBouncer Transaction Pooler `DATABASE_URL` + Direct `DIRECT_URL` + included [`supabase-rls.sql`](apps/server/prisma/supabase-rls.sql) PostgREST lockdown).
- **Auth & Hardening:** Anti-enumeration `prelogin`, rotating refresh token families with reuse detection, immediate session revocation, TOTP & WebAuthn 2FA + backup codes, CSRF double-submit cookies, CORS allowlist, Helmet CSP/HSTS, rate limiting + 15-minute lockout, and Pino secret redaction.
- **Sync & Offline Support:** Monotonic `syncSeq` incremental `/api/v1/sync`, optimistic revision concurrency (`409 REVISION_CONFLICT`), non-destructive `(Conflict Copy)` preservation, encrypted IndexedDB cache (web), and encrypted SQLite cache (desktop).
- **V2 Features:** Live TOTP authenticator, Watchtower dashboard (weak/reused/old/HIBP k-anonymity 5-char SHA-1 prefix), private SSRF-hardened favicon proxy, item version history, session management, email login alerts (Mailpit/SMTP or mock), Windows Hello quick-unlock (cold-start + N-day master password policy), and `SetWindowDisplayAffinity` screen-capture protection.
- **Import / Export:** First-class 26-column NordPass CSV importer, Chrome/Edge/Firefox CSV, Bitwarden JSON, 1Password CSV / `.1pux`, LastPass CSV; password-protected `.vaultkey.json` and formula-safe plain CSV exports.

---

## Prerequisites

### Common (Web + Server)

- **Node.js** `>= 22.0.0`
- **pnpm** `12.18.0` (enable via `corepack enable && corepack prepare pnpm@12.18.0 --activate`)
- **PostgreSQL** `16+` (local service or Docker)

### Additional for Windows Desktop (Tauri v2)

- **Rust** stable toolchain (`x86_64-pc-windows-msvc`) via [rustup](https://rustup.rs/)
- **Visual Studio Build Tools / Community 2022** with _Desktop development with C++_ (MSVC linker + Windows SDK)
- **Microsoft Edge WebView2 Runtime** (pre-installed on Windows 11)
- **NSIS** and/or **WiX Toolset** (auto-fetched/cached by Tauri CLI during bundling)

---

## Local Development

### 1. Install Dependencies & Configure Environment

```bash
pnpm install
cp .env.example .env
```

Edit `.env` if your local PostgreSQL credentials or ports differ from the default:

```env
DATABASE_URL="postgresql://vaultkey:vaultkey_dev_password@localhost:5432/vaultkey?schema=public"
```

### 2. Initialize Database & Seed Synthetic Demo Data

Ensure PostgreSQL is running, then generate the Prisma client, apply migrations, and optionally seed synthetic demo data:

```bash
pnpm --filter @vaultkey/core build
pnpm --filter @vaultkey/server prisma:generate
pnpm db:migrate
pnpm db:seed
```

`pnpm db:seed` creates a purely synthetic demo account (`demo@vaultkey.local` / `Synthetic-Demo-Master-Key-2026!`) with encrypted folders, tags, and sample entries across all 6 item types. It is idempotent and safe to re-run.

### 3. Run Development Servers

Start the backend API (`http://localhost:3001`, OpenAPI docs at `http://localhost:3001/api/v1/docs`) and the Vite web SPA (`http://localhost:5173`, proxying `/api/*` to `http://localhost:3001`):

```bash
pnpm dev
```

Or run individual workspaces:

```bash
pnpm --filter @vaultkey/server dev
pnpm --filter @vaultkey/web dev
```

To launch the Tauri desktop app in dev mode (against the running backend):

```bash
pnpm --filter desktop tauri dev
```

---

## Building

### Build Libraries, Server & Web SPA

```bash
pnpm build
```

Or build targets individually:

```bash
pnpm --filter @vaultkey/core build
pnpm --filter @vaultkey/ui build
pnpm --filter @vaultkey/server build
pnpm --filter @vaultkey/web build
```

### Build Windows Desktop Installer (`.exe` / `.msi`)

On Windows with the `x86_64-pc-windows-msvc` toolchain:

```powershell
# Recommended on multi-drive Windows setups to keep large Rust build artifacts off C:
$env:CARGO_TARGET_DIR = "E:\cargo-target\vaultkey"
pnpm --filter desktop tauri build
```

Installers are written under `$CARGO_TARGET_DIR\release\bundle\` (or `apps/desktop/src-tauri/target/release/bundle/`):

- **NSIS Setup:** `bundle/nsis/VaultKey_0.1.0_x64-setup.exe`
- **WiX MSI:** `bundle/msi/VaultKey_0.1.0_x64_en-US.msi`

#### Windows Toolchain & Signing Notes

- **MSVC vs GNU:** VaultKey's Rust backend links against Win32 DPAPI (`CryptProtectData`/`CryptUnprotectData`), Windows Hello (`UserConsentVerifier`), `WTSRegisterSessionNotification`, and WebView2 COM bindings via the `windows` crate. Use the **`x86_64-pc-windows-msvc`** toolchain (`rustup default stable-x86_64-pc-windows-msvc`); MinGW/GNU toolchains are unsupported for WinRT/Windows Hello APIs.
- **Code Signing & Updater:** `apps/desktop/src-tauri/tauri.conf.json` ships with `certificateThumbprint: null`, `createUpdaterArtifacts: false`, and a placeholder `plugins.updater.pubkey` so local builds succeed without signing secrets. Before distributing installers, configure a valid EV/OV Authenticode certificate thumbprint, generate a real Minisign updater keypair (`pnpm --filter desktop tauri signer generate`), and host release manifests over HTTPS.

---

## Supabase PostgreSQL Setup (Managed Cloud Database)

VaultKey supports **Supabase PostgreSQL** out of the box while preserving strict zero-knowledge login security.

> **Why VaultKey does not send your Master Password to Supabase Auth:** Standard hosted auth APIs receive the user's plaintext password. To uphold VaultKey's zero-knowledge guarantee, the client derives `MasterKey` and `AuthKey` locally with Argon2id + HKDF, sends only `AuthKey` to VaultKey's Fastify `/api/v1/auth/*` endpoints (with anti-enumeration `prelogin`, Argon2id server hashing, TOTP/WebAuthn 2FA, and rotating refresh token families), and stores ciphertext in Supabase PostgreSQL.

### Step-by-Step Supabase Configuration

1. **Create a Supabase Project:** Go to [supabase.com](https://supabase.com), create a project, and save your database password.
2. **Copy Both Connection Strings** (_Project Settings → Database → Connection String_):
   - **`DATABASE_URL`** (Runtime — Transaction Pooler, port `6543`):
     ```env
     DATABASE_URL="postgresql://postgres.<PROJECT_REF>:<DB_PASSWORD>@aws-0-<REGION>.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=10&sslmode=require"
     ```
   - **`DIRECT_URL`** (Migrations — Direct Connection, port `5432`):
     ```env
     DIRECT_URL="postgresql://postgres:<DB_PASSWORD>@db.<PROJECT_REF>.supabase.co:5432/postgres?sslmode=require"
     ```
3. **Apply Prisma Migrations:**
   ```bash
   pnpm --filter @vaultkey/server prisma:generate
   pnpm db:migrate
   ```
4. **Lock Down Supabase's Public Data API (Required):**
   Open the **Supabase SQL Editor** and execute [`apps/server/prisma/supabase-rls.sql`](apps/server/prisma/supabase-rls.sql). This enables Row Level Security on all 16 tables with zero permissive policies for `anon`/`authenticated` and revokes direct PostgREST grants, ensuring only VaultKey's authenticated backend can query the database.
5. **Optional — Seed Demo Data:**
   ```bash
   # Uses synthetic demo credentials by default (override via SEED_DEMO_PASSWORD if desired)
   pnpm db:seed
   ```

---

## Self-Hosting & Docker Compose

The repository includes a complete multi-container stack in `docker-compose.yml`:

- `postgres` (`postgres:16-alpine`) with persistent `vaultkey_pgdata` volume
- `mailpit` (`axllent/mailpit:latest`) catching SMTP login alert emails on port `1025` (Web UI on `http://localhost:8025`)
- `server` (`apps/server/Dockerfile`, non-root `node` user, runs `prisma migrate deploy` on startup)
- `web` (`apps/web/Dockerfile`, `nginx:1.27-alpine` serving the SPA on port `5173` and proxying `/api/` to `server:3001`)

### Quick Local Compose Start

```bash
docker compose up --build
```

Then open:

- **Web App:** `http://localhost:5173`
- **Mailpit UI (dev login alert emails):** `http://localhost:8025`
- **API Health & OpenAPI Docs:** `http://localhost:3001/api/v1/health` and `http://localhost:3001/api/v1/docs`

### Production Self-Hosting Checklist

1. **Terminate TLS at a Reverse Proxy:** Place Caddy, Traefik, or Nginx with Let's Encrypt/ACME HTTPS in front of VaultKey (`web` or `server`). Never expose VaultKey over plain HTTP on untrusted networks—browser WebCrypto (`crypto.subtle`) and WebAuthn require a secure context (`https://`), and `NODE_ENV=production` marks auth cookies `Secure`.
2. **Set `NODE_ENV=production` and Strong Secrets:** Generate unique cryptographic secrets (never reuse `.env.example` defaults):

   ```bash
   # 32-byte secrets for JWT_ACCESS_SECRET, CSRF_SECRET, SERVER_PRELOGIN_SECRET, APP_ENCRYPTION_KEY
   openssl rand -hex 32
   ```

   Configure `.env` (loaded by `docker compose`):
   - `NODE_ENV=production`
   - `POSTGRES_PASSWORD=<strong-password>`
   - `JWT_ACCESS_SECRET=<64-hex-chars>`
   - `CSRF_SECRET=<64-hex-chars>`
   - `SERVER_PRELOGIN_SECRET=<64-hex-chars>`
   - `APP_ENCRYPTION_KEY=<64-hex-chars>` (exact 32-byte hex required by `apps/server/src/config.ts`)
   - `CORS_ORIGINS=https://vault.yourdomain.com`
   - `WEBAUTHN_RP_IDS=vault.yourdomain.com`
   - `WEBAUTHN_ORIGINS=https://vault.yourdomain.com`
   - `HIBP_MODE=live` / `FAVICON_MODE=live` (optional; keep `mock` in air-gapped environments)
   - `EMAIL_MODE=smtp` with your production `SMTP_HOST`, `SMTP_PORT`, and `SMTP_FROM` (and disable/remove the dev `mailpit` service)

3. **Back Up PostgreSQL Regularly:**

   ```bash
   docker compose exec -T postgres pg_dump -U vaultkey -Fc vaultkey > vaultkey-backup-$(date +%F).dump
   ```

   Note that database backups contain only ciphertext and sync metadata; users still require their Master Password or printed Emergency Kit Recovery Key to decrypt vaults.

---

## Testing & Verification

```bash
# Formatting, linting, and strict TypeScript typechecking
pnpm format:check
pnpm lint
pnpm typecheck

# Unit & API integration tests (core + server + web)
pnpm test

# Playwright end-to-end tests (with mocked external adapters)
pnpm test:e2e

# Desktop Rust unit tests (crypto, SQLite cache, DPAPI, Windows Hello policy)
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```
