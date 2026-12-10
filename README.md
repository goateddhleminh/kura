<p align="center">
  <img src="docs/assets/vaultkey-logo.svg" alt="Kura Logo" width="88" height="88" />
</p>

# 🔐 Kura

[![CI](https://github.com/goateddhleminh/vaultkey/actions/workflows/ci.yml/badge.svg)](https://github.com/goateddhleminh/vaultkey/actions/workflows/ci.yml)
[![Latest Release](https://img.shields.io/github/v/release/goateddhleminh/vaultkey?style=flat-square&color=18181B)](https://github.com/goateddhleminh/vaultkey/releases/latest)
[![Platform](<https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011%20(x64)-09090B?style=flat-square>)](https://github.com/goateddhleminh/vaultkey/releases/latest)
[![Security](https://img.shields.io/badge/Security-Argon2id%20%2B%20XChaCha20--Poly1305-047857?style=flat-square)](docs/SECURITY.md)

> _A quiet, zero-knowledge Windows vault for your passwords, multi-account game inventories, and Gmail-linked logins._

Kura (_蔵_, storehouse) is an open-source Windows desktop password manager built with Tauri v2 and Rust. It encrypts your credentials, 2FA codes, notes, and account screenshots locally on your PC before anything ever touches disk.

## 🌟 Highlights

- Attach up to 6 encrypted screenshots per account (`PNG`, `JPEG`, `WebP`, or direct `Ctrl+V` paste from Windows Snipping Tool) so you can tell game accounts apart by their skins, items, or rank without logging in first.
- Mark logins that use Google / Gmail, Apple, Discord, Steam, GitHub, Microsoft, or Facebook, and link them straight to the real parent account for one-click copy and reverse backlinks (`Used to sign in to`).
- Works completely offline out of the box in a local encrypted SQLite database, with an optional self-hostable sync server if you want multi-device sync later.
- Permanently caches website logos inside SQLite once loaded so your account list stays recognizable offline.
- Frameless Apple Glass desktop interface with draggable split panes, live 6-digit TOTP authenticator codes, Watchtower password checks, Windows Hello quick-unlock, auto-clearing clipboard, and English + Vietnamese support.
- One-click import from NordPass, Bitwarden, 1Password, LastPass, Chrome, Edge, and Firefox.

## ℹ️ Overview

Most password managers treat every login as a plain text row. That breaks down quickly when you juggle several game accounts and forget which one owns a specific skin, or when half your accounts sign in through different Gmail addresses and you end up mistaking a Gmail password for a site password.

Kura solves both problems inside a fast native Windows app. Every entry (passwords, URLs, 2FA secrets, cards, notes, SSO account references, and uploaded screenshots) is encrypted locally with Argon2id, HKDF-SHA256, and XChaCha20-Poly1305. You can run it as a single self-contained portable folder on your PC or USB drive with zero cloud accounts required.

> **Security notice:** Kura uses audited cryptographic primitives (`libsodium` Argon2id, HKDF-SHA256, XChaCha20-Poly1305, AES-256-GCM), though the app itself has not yet had an independent third-party security audit. Keep a separate backup for critical credentials until an audit is completed. Read the full threat model and key hierarchy in [`docs/SECURITY.md`](docs/SECURITY.md).

### ✍️ Author

Kura is built and maintained by [goateddhleminh](https://github.com/goateddhleminh). It started as a personal Windows vault designed to keep multi-account game logins, inventory screenshots, and Gmail-linked accounts organized in one offline-first place.

## 🚀 Usage

1. Launch Kura and create a local vault with a master password (save the printable 128-bit Recovery Key PDF somewhere safe).
2. Press `Ctrl+N` to add an account. Paste a game inventory screenshot directly with `Ctrl+V`, or switch the sign-in method to **Google / Gmail Login** and link it to your Gmail entry.
3. Press `Ctrl+K` to jump straight to any account by title, username, website, linked Gmail, or screenshot caption (for example, `"Butterfly Knife"`).
4. Drag the divider between panes to widen or narrow the sidebar and account list, or double-click a divider to reset it.

| Shortcut | Action                                                                             |
| -------- | ---------------------------------------------------------------------------------- |
| `Ctrl+K` | Search titles, usernames, URLs, linked Gmail/SSO accounts, and screenshot captions |
| `Ctrl+N` | Create a new vault item                                                            |
| `Ctrl+C` | Copy the primary secret of the selected item (auto-clears after 30s)               |
| `Ctrl+V` | Paste a screenshot directly inside the item editor                                 |
| `Ctrl+L` | Lock the vault immediately and wipe the in-memory key                              |

## ⬇️ Installation

Download the latest release from the [GitHub Releases](https://github.com/goateddhleminh/vaultkey/releases/latest) page:

- **Portable ZIP (recommended, no install needed):** Download `Kura_0.1.0_x64-portable.zip`, unzip it anywhere (Desktop, a folder, or a USB drive), and double-click `Kura.exe`. Your encrypted vault stays self-contained inside `./data/`.
- **Windows Installer:** Download `Kura_0.1.0_x64-setup.exe` (NSIS) or `Kura_0.1.0_x64_en-US.msi` (MSI) for a standard Start Menu install.

**Requirements:** Windows 10 or Windows 11 (64-bit / x64). No internet connection, backend server, or account registration is required.

## 💭 Feedback and Contributing

Found a bug, have an idea for a new feature, or want to help translate Kura into another language? Please open a ticket on the [Issues page](https://github.com/goateddhleminh/vaultkey/issues) or send a pull request.

<details>
<summary>🛠️ Building from source & optional self-hosted sync (for developers)</summary>

### Prerequisites

- Node.js `>= 22.0.0` and `pnpm` `12.18.0` (`corepack enable && corepack prepare pnpm@12.18.0 --activate`)
- Rust stable toolchain via [rustup](https://rustup.rs/) (`x86_64-pc-windows-msvc` or `x86_64-pc-windows-gnu`)
- PostgreSQL 16+ (only if self-hosting the optional sync server)

### Build Windows desktop packages locally

```powershell
git clone https://github.com/goateddhleminh/vaultkey.git
cd vaultkey
pnpm install
pnpm --filter @vaultkey/core build
pnpm --filter @vaultkey/ui build
pnpm --filter desktop tauri build
```

Installers are written to `apps/desktop/src-tauri/target/release/bundle/`.

### Verification commands

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm test
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

### Optional self-hosted sync server

Kura works completely offline, or you can run the included Fastify + Prisma + PostgreSQL ciphertext sync API (`apps/server`):

```bash
docker compose up --build -d
# API runs at http://localhost:3001/api/v1 (OpenAPI docs at /docs)
```

For managed Supabase PostgreSQL, copy `apps/server/.env.example` to `apps/server/.env`, set `DATABASE_URL`, `DIRECT_URL`, and strong random secrets, then run `pnpm db:migrate` and apply `apps/server/prisma/supabase-rls.sql`.

</details>
