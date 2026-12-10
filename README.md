<p align="center">
  <img src="docs/assets/vaultkey-logo.svg" alt="Kura Logo" width="108" height="108" />
</p>

<h1 align="center">Kura — Zero-Knowledge Windows Password Manager &amp; Multi-Account Game Vault</h1>

<p align="center">
  <a href="https://github.com/goateddhleminh/vaultkey/actions/workflows/ci.yml"><img src="https://github.com/goateddhleminh/vaultkey/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/goateddhleminh/vaultkey/releases/latest"><img src="https://img.shields.io/github/v/release/goateddhleminh/vaultkey?style=flat-square&color=18181B" alt="Latest Release" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011%20(x64)-09090B?style=flat-square" alt="Platform: Windows" />
  <img src="https://img.shields.io/badge/Crypto-Argon2id%20%2B%20XChaCha20--Poly1305-047857?style=flat-square" alt="Crypto" />
  <img src="https://img.shields.io/badge/i18n-English%20%2B%20Ti%E1%BA%BFng%20Vi%E1%BB%87t-3F3F46?style=flat-square" alt="Languages" />
</p>

**Kura** _(蔵 — fortified storehouse)_ is a fast, open-source, **zero-knowledge password manager for Windows** (standalone portable `.zip`, `.msi`, and `.exe` native app powered by **Tauri v2 + Rust**) designed for power users and **multi-account gamers**.

Unlike ordinary password managers, Kura combines a frameless **Apple Glass translucent desktop interface** with **end-to-end encrypted account screenshots** (inventory, skins, characters, ranks, rare items), **permanently cached website logos**, **resizable split panes**, and **Google / Gmail & SSO linked account references**—so you always know which account owns the items you want and which Gmail signs into it, without logging into ten accounts first.

All vault data—usernames, passwords, URLs, notes, 2FA/TOTP keys, payment cards, Wi-Fi keys, custom fields, folder names, tags, SSO account links, and **every uploaded account screenshot**—is encrypted locally on your Windows PC before it ever touches disk or an optional sync server.

> **Security Notice:** Kura uses audited cryptographic primitives (`libsodium` Argon2id, HKDF-SHA256, XChaCha20-Poly1305 / AES-256-GCM), **but has not yet undergone an independent third-party cryptographic and application security audit.** Do not rely on it as your sole store for mission-critical credentials in public production until an independent audit is completed. See [`docs/SECURITY.md`](docs/SECURITY.md).

---

## Why Choose Kura for Windows?

### 1. Visual Account & Game Inventory Screenshots (Encrypted)

- **Attach up to 6 screenshots per account** (`PNG`, `JPEG`, `WebP`) via file picker, drag-and-drop, or direct **`Ctrl+V` paste from Windows Snipping Tool (`Win+Shift+S`)**.
- **At-a-glance cover thumbnails** right inside the account list alongside **permanently cached website logos** stored in your local SQLite database for instant offline reloads.
- **Instant Lightbox inspection** with zoom and `←` / `→` keyboard navigation to verify skins, inventory slots, or gear.
- **Search by screenshot caption, website, or linked Gmail** (`Ctrl+K`) — type `"Butterfly Knife"` or `"gmail"` to jump straight to that account.
- **100% Zero-Knowledge:** Screenshots are resized/compressed client-side and encrypted inside the item's XChaCha20-Poly1305 ciphertext blob.

### 2. Google / Gmail & SSO Linked Account References

- **Dedicated Sign-in Method:** Mark any website or game login as **Google / Gmail Login** (or Apple, Microsoft, Discord, Steam, GitHub, Facebook) so you never mistake a Gmail login for a separate website password.
- **Clickable Account References & Reverse Backlinks:** Link directly to your actual Gmail account in Kura—copy its email or password in one click, jump straight to the Gmail entry, and see **`Used to sign in to (N)`** on your Gmail account listing every site/game that depends on it.

### 3. Native Windows Desktop Performance, Apple Glass UI & Hardening

- **Frameless Apple Glass Desktop App (Tauri v2 + Rust):** Smoked translucent frosted-glass materials, macOS-style traffic-light controls, draggable titlebar, 2×3 category tiles, and **draggable resizable split panes** (saved automatically across restarts).
- **100% Offline-First Encrypted SQLite Vault:** Works completely standalone out of the box with zero backend required, or pairs with an optional self-hostable PostgreSQL / Supabase sync server with non-destructive `(Conflict Copy)` preservation.
- **Windows Hello & DPAPI:** Optional biometric/PIN quick-unlock protected by Windows Credential Manager / DPAPI plus `SetWindowDisplayAffinity` screen-capture protection.
- **Auto-Clear Clipboard & Auto-Lock:** Automatically wipes copied secrets after 30 seconds (configurable) and locks on inactivity or Windows sleep/lock.

### 4. Security Dashboard, 2FA & Seamless Migration

- **Built-In Live TOTP Authenticator:** 6-digit 2FA codes with animated circular countdown rings and `otpauth://` URI support.
- **Watchtower Security Audit:** Local in-memory scoring for weak, reused, old, and missing-2FA passwords (smartly skipping passwordless Google/SSO accounts), plus privacy-preserving **HaveIBeenPwned k-anonymity breach checks**.
- **One-Click Importers:** Import directly from **NordPass (26-column CSV with full UTF-8/Vietnamese support)**, **Bitwarden JSON**, **1Password CSV / `.1pux`**, **LastPass CSV**, and **Chrome / Edge / Firefox CSV**. Export to password-protected `.vaultkey.json` or formula-safe CSV.
- **English + Vietnamese (`en` / `vi`)** localization.

---

## Feature Comparison

| Capability                                        | Kura (Windows)                                           | Typical Cloud Password Managers          |
| ------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------- |
| Zero-knowledge Argon2id + XChaCha20-Poly1305      | Yes (client-side only)                                   | Varies                                   |
| Encrypted account / game inventory screenshots    | **Yes (thumbnails, captions, lightbox, `Ctrl+V` paste)** | Paid tier or plain file attachments only |
| Google / Gmail & SSO linked account references    | **Yes (1-click copy, jump-to-account & backlinks)**      | Rarely supported                         |
| Permanently cached website logos (offline-ready)  | **Yes (saved in local SQLite)**                          | Online-only or reloads on launch         |
| Standalone Portable ZIP (no install required)     | **Yes (`Kura_0.1.0_x64-portable.zip`)**                  | Rare                                     |
| Offline-first encrypted SQLite + optional sync    | **Yes (with conflict copy preservation)**                | Often cloud-required                     |
| Windows Hello + DPAPI + Screen-capture block      | **Yes (native Rust/Win32)**                              | Limited                                  |
| NordPass / Bitwarden / 1Password / Browser import | **Yes**                                                  | Partial                                  |

---

## Install on Windows

### Option A: Download Pre-Built Release (No-Install Portable ZIP or Installer)

Download from the [GitHub Releases](https://github.com/goateddhleminh/vaultkey/releases/latest) page:

- **Portable ZIP (No Installation Needed):** **`Kura_0.1.0_x64-portable.zip`** — unzip anywhere (Desktop, folder, or USB drive) and double-click **`Kura.exe`**. Keeps your encrypted SQLite vault self-contained inside `./data/` with zero installation or admin rights.
- **NSIS Setup Installer:** **`Kura_0.1.0_x64-setup.exe`** — standard Start Menu & desktop installation for Windows 10 / 11 (x64).
- **MSI Installer:** **`Kura_0.1.0_x64_en-US.msi`** — enterprise/Windows Installer package.

Launch **Kura**, create your zero-knowledge account (works completely offline right out of the box—save your printable **128-bit Recovery Key Emergency Kit PDF**), and start adding accounts & screenshots.

### Option B: Build Locally

#### Prerequisites

- **Node.js** `>= 22.0.0` & **pnpm** `12.18.0` (`corepack enable && corepack prepare pnpm@12.18.0 --activate`)
- **Rust** stable toolchain via [rustup](https://rustup.rs/) (`x86_64-pc-windows-msvc` with Visual Studio Build Tools C++ workload, or `x86_64-pc-windows-gnu`)
- **PostgreSQL 16+** _(optional — only needed if self-hosting the sync backend)_

```powershell
# 1. Clone and install dependencies
git clone https://github.com/goateddhleminh/vaultkey.git
cd vaultkey
pnpm install

# 2. Build shared core & UI packages
pnpm --filter @vaultkey/core build
pnpm --filter @vaultkey/ui build

# 3. Build native Windows .msi and -setup.exe installers
pnpm --filter desktop tauri build
```

Installers are emitted under `apps/desktop/src-tauri/target/release/bundle/`:

- `msi/Kura_0.1.0_x64_en-US.msi`
- `nsis/Kura_0.1.0_x64-setup.exe`

---

## Self-Hosting the Sync Backend (Optional: Docker Compose or Supabase)

Kura works 100% offline locally and optionally pairs with a hardened **Fastify + Prisma + PostgreSQL** ciphertext sync API (`/api/v1`).

### Quick Local / Self-Hosted Stack (Docker Compose)

```bash
docker compose up --build -d
# Sync API runs at http://localhost:3001/api/v1 (OpenAPI docs at /docs)
# Mailpit email alert preview runs at http://localhost:8025
```

### Managed Supabase PostgreSQL Setup

1. Copy `apps/server/.env.example` to `apps/server/.env` and set:
   - `DATABASE_URL` — Supabase **Transaction Pooler** (`:6543` with `?pgbouncer=true&connection_limit=1&sslmode=require`)
   - `DIRECT_URL` — Supabase **Direct / Session** URL (`:5432`) for Prisma migrations
   - Strong random secrets for `JWT_ACCESS_SECRET`, `CSRF_SECRET`, `SERVER_PRELOGIN_SECRET`, and `APP_ENCRYPTION_KEY`
2. Run migrations and apply PostgREST Row-Level Security lockdown:
   ```bash
   pnpm db:migrate
   # Run apps/server/prisma/supabase-rls.sql in Supabase SQL Editor to block anon/authenticated PostgREST access
   ```
3. Start the sync server (`pnpm --filter @vaultkey/server dev`) and launch Kura Desktop (`pnpm --filter desktop tauri dev`).

---

## Architecture Overview

```text
vaultkey/
├── packages/
│   ├── core/          # @vaultkey/core: Argon2id/HKDF/XChaCha20-Poly1305/AES-256-GCM,
│   │                  # Zod schemas (incl. encrypted VaultItemImage & SSO references), LWW sync, TOTP, importers
│   └── ui/            # @vaultkey/ui: Apple Glass React 19 + Tailwind v4 + Radix UI + Framer Motion + EN/VI i18n
├── apps/
│   ├── desktop/       # Tauri v2 (Rust) Windows app, SQLite ciphertext & favicon cache, Windows Hello/DPAPI
│   └── server/        # Fastify 5 REST API (/api/v1), Prisma ORM, PostgreSQL/Supabase, OpenAPI
├── scripts/
│   └── seed.ts        # Idempotent synthetic demo seeder
└── docs/
    └── SECURITY.md    # Threat model, Mermaid key hierarchy, zero-knowledge boundaries
```

### Keyboard Shortcuts

| Shortcut | Action                                                                                                            |
| -------- | ----------------------------------------------------------------------------------------------------------------- |
| `Ctrl+K` | Focus instant client-side search (matches titles, usernames, notes, URLs, linked Gmail/SSO & screenshot captions) |
| `Ctrl+N` | Create a new vault item                                                                                           |
| `Ctrl+C` | Copy primary secret of the selected item (auto-clears clipboard)                                                  |
| `Ctrl+L` | Immediately lock vault & zeroize in-memory Vault Key                                                              |
| `Ctrl+V` | Paste a screenshot directly inside the item editor's image section                                                |

---

## Development & Verification Commands

```bash
pnpm format:check     # Verify Prettier formatting
pnpm lint             # ESLint across all packages
pnpm typecheck        # Strict TypeScript checks
pnpm build            # Build @vaultkey/core, @vaultkey/ui, @vaultkey/server, and desktop frontend
pnpm test             # Vitest unit, crypto, API integration & UI regression tests
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml   # Rust desktop security tests
pnpm db:seed          # Seed synthetic demo vault items (no real credentials)
```

---

## Security Architecture Summary

- **Key Derivation:** Master Password + per-user random salt → **Argon2id** (`>= 64 MiB`, `t >= 3`, `p = 1`) → 512-bit output → **HKDF-SHA256** split into `MasterKey` (client-only) and `AuthKey` (Argon2id-hashed server-side).
- **Item & Image Encryption:** Random 256-bit `VaultKey` encrypts every item—including attached screenshots and SSO references—via **XChaCha20-Poly1305** (or AES-256-GCM) with unique random nonces and Associated Authenticated Data (`vaultId`, `itemId`).
- **Password Rotation:** Changing the master password only re-wraps the `VaultKey` and revokes other sessions—no bulk item re-encryption needed.
- **Full Threat Model & Diagrams:** See [`docs/SECURITY.md`](docs/SECURITY.md).

---

## Keywords & Topics

`kura` · `password-manager` · `zero-knowledge` · `windows-desktop-app` · `tauri-v2` · `rust` · `argon2id` · `xchacha20-poly1305` · `game-account-manager` · `multi-account-vault` · `encrypted-screenshots` · `offline-password-manager` · `totp-authenticator` · `self-hosted` · `supabase` · `postgresql`
