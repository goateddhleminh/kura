# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Individuals and developers on Windows desktop and web who manage daily logins, payment cards, secure notes, identities, Wi-Fi credentials, software licenses, and TOTP 2FA secrets, including users migrating from NordPass, Bitwarden, 1Password, LastPass, or browser password exports.

## Product Purpose

VaultKey is a self-hosted, zero-knowledge password manager running as a shared React UI across both a web SPA (`apps/web`) and a Windows Tauri v2 desktop application (`apps/desktop`). Success means instant, confident daily retrieval (`Ctrl+K` search, one-click masked secret copy with clipboard auto-clear, live TOTP codes), effortless multi-client sync with non-destructive conflict handling, and clear, actionable security posture via Watchtower and account 2FA.

## Positioning

True client-side zero-knowledge encryption (Argon2id -> HKDF -> XChaCha20-Poly1305 / AES-256-GCM) with first-class offline SQLite sync on Windows desktop, native DPAPI/Windows Hello quick-unlock, and first-class 26-column NordPass CSV + Vietnamese UTF-8 import support—with zero telemetry and full self-hostability.

## Operating Context

Used frequently in short bursts throughout the workday (unlocking, searching, copying a password or TOTP code, checking a card or note, locking) and occasionally in deeper maintenance sessions (Watchtower security audit, importing/exporting vaults, managing 2FA/sessions/Emergency Kit). Runs inside both desktop browser windows and a native Windows Tauri window in light and dark environments, in English (`en`) and Vietnamese (`vi`).

## Capabilities and Constraints

- Shared component library (`packages/ui`) consumed by both `apps/web` and `apps/desktop` (Tailwind CSS v4 + Radix UI + Lucide icons + React 19).
- Screens: Auth (Login, Signup + Recovery Key Emergency Kit PDF, Lock/Unlock), 3-pane Vault (Sidebar, Item List, Item Detail / Editor, Conflict Banner, Item Version History, live TOTP), Password Generator, Watchtower Security Dashboard, Import/Export Wizard, Settings (General, Security/2FA/WebAuthn, Sessions, Change Master Password, Delete Account).
- Must preserve all existing functional wiring, `data-testid` attributes used by Playwright E2E tests, keyboard shortcuts (`Ctrl+K`, `Ctrl+N`, `Ctrl+C`, `Ctrl+L`), English + Vietnamese (`en`/`vi`) i18n, light + dark themes, and zero telemetry / no external third-party tracking.
- No invented commercial claims, user counts, testimonials, or unverified security certifications.

## Evidence on Hand

- Working local backend (`http://localhost:3001`), web app (`http://localhost:5173`), and Windows desktop app (`vaultkey-desktop.exe`) with synthetic demo vault data (6 item types, 2 folders including Vietnamese UTF-8, 2 tags).
- Passing automated test suites: 52 Vitest unit/integration tests, 10 Rust tests, 4 Playwright E2E specs.

## Product Principles

- Earned familiarity and task speed over decorative novelty—daily secret lookup should feel instantaneous and calm.
- Honest security affordances—masked secrets, clipboard auto-clear countdowns, offline sync status, conflict preservation, and lock states must be unmistakably clear without theatrical "cyber" clichés.
- Cross-surface consistency—auth, 3-pane vault, Watchtower, generator, import/export, and settings share one coherent typographic, surface, and interaction vocabulary in both light and dark modes.
- Full bilingual craft—every label, truncation boundary, and control fits cleanly in both English and Vietnamese (`en`/`vi`).

## Accessibility & Inclusion

- Keyboard-first workflows (`Ctrl+K`, `Ctrl+N`, `Ctrl+C`, `Ctrl+L`, visible `:focus-visible` states on every control).
- Contrast >= 4.5:1 for body and secondary labels in both light and dark themes, plus `prefers-reduced-motion: reduce` support.
