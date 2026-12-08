# VaultKey Security Architecture & Threat Model

**Status:** Pre-audit engineering baseline  
**Scope:** `@vaultkey/core`, `@vaultkey/ui`, `@vaultkey/server`, `@vaultkey/web`, and `desktop` (Tauri v2)

> **Audit Recommendation:** VaultKey implements standard audited primitives (`libsodium-wrappers-sumo`, WebCrypto, RustCrypto, `argon2`, `@simplewebauthn/server`), **but has not yet received an independent third-party cryptographic and application security audit.** Do not deploy to public production or rely on it as your sole store for high-stakes credentials until a qualified third-party audit is completed.

---

## 1. Security Goals & Zero-Knowledge Invariant

VaultKey is designed so that **compromise of the server, PostgreSQL database, network backups, or server logs does not expose plaintext vault secrets**.

1. All sensitive vault data is encrypted on the client with authenticated encryption (`XChaCha20-Poly1305` by default, or `AES-256-GCM`) using unique random nonces and strict context-bound Additional Authenticated Data (AAD) before transmission.
2. The master password and `VaultKey` never leave the client.
3. Changing the master password re-wraps the existing 256-bit `VaultKey` under a new `MasterKey` and fresh salt without re-encrypting vault items, preserving Emergency Kit recovery compatibility.
4. Zero telemetry or third-party analytics SDKs are included. External lookups (HIBP k-anonymity password breach check, favicon retrieval, login email alerts) are isolated behind server adapters and never receive plaintext vault items.

---

## 2. Cryptographic Key Hierarchy

```mermaid
flowchart TD
    MP["Master Password (UTF-8)"] --> KDF["Argon2id (m >= 64 MiB, t >= 3, p = 1)"]
    US["User Salt (16 random bytes)"] --> KDF
    KDF --> IKM["512-bit IKM (64 bytes)"]

    IKM -->|"HKDF-SHA256<br/>info: vaultkey:master-key:v1"| MK["MasterKey (256-bit)"]
    IKM -->|"HKDF-SHA256<br/>info: vaultkey:auth-key:v1"| AK["AuthKey (256-bit)"]

    AK -->|"Sent over TLS"| SRV_HASH["Server: Argon2id(AuthKey)<br/>stored in auth.auth_key_hash"]

    VK["VaultKey (256-bit CSPRNG)"] -->|"Wrapped with MasterKey<br/>XChaCha20-Poly1305<br/>AAD: vaultkey:wrap:v1:master"| WVK["user_keys.wrapped_vault_key"]

    RK["Recovery Key (128-bit CSPRNG)<br/>Crockford Base32 Emergency Kit"] --> HKDF_REC["HKDF-SHA256<br/>info: vaultkey:recovery-key:v1"]
    RS["Recovery Salt (16 random bytes)"] --> HKDF_REC
    HKDF_REC --> RWK["RecoveryWrappingKey (256-bit)"]
    VK -->|"Wrapped with RecoveryWrappingKey<br/>XChaCha20-Poly1305<br/>AAD: vaultkey:wrap:v1:recovery"| WVKR["user_keys.wrapped_vault_key_by_recovery<br/>(self-contained recoverySalt)"]

    VK -->|"AAD: vaultkey:item:v1:vaultId:itemId:type"| ITEMS["Encrypted Items & Item Versions"]
    VK -->|"AAD: vaultkey:folder:v1:vaultId:folderId"| FOLDERS["Encrypted Folders"]
    VK -->|"AAD: vaultkey:tag:v1:vaultId:tagId"| TAGS["Encrypted Tags"]
    VK -->|"AAD: vaultkey:vault:v1:vaultId"| VAULTS["Encrypted Vault Metadata"]
    VK -->|"AAD: vaultkey:private-key:v1"| PRIV["V3 X25519 Private Key<br/>(user_keys.wrapped_private_key)"]

    subgraph Desktop ["Windows Desktop Quick Unlock (Tauri v2)"]
        QUK["QuickUnlockKey (256-bit CSPRNG)"] -->|"DPAPI CryptProtectData<br/>Current-User Bound"| WCM["Windows Credential Manager"]
        VK -->|"Wrapped with QuickUnlockKey<br/>AAD: vaultkey:quick-unlock:v1"| SQLITE_QU["SQLite cached_auth_meta<br/>(Allowed only after cold-start Master Password,<br/>within N days & < 3 failures)"]
    end
```

### Cryptographic Primitives

| Component        | Purpose                                                 | Library / API                                                                    |
| :--------------- | :------------------------------------------------------ | :------------------------------------------------------------------------------- |
| `@vaultkey/core` | Argon2id KDF (`p=1`, `m>=65536 KiB`, `t>=3`)            | `libsodium-wrappers-sumo` (`crypto_pwhash_ALG_ARGON2ID13`)                       |
| `@vaultkey/core` | HKDF-SHA256 key splitting & recovery derivation         | WebCrypto `crypto.subtle` (`HKDF`, `SHA-256`)                                    |
| `@vaultkey/core` | Primary AEAD (24-byte random nonce + 16-byte tag)       | `libsodium-wrappers-sumo` (`crypto_aead_xchacha20poly1305_ietf_*`)               |
| `@vaultkey/core` | Secondary AEAD (12-byte random nonce + 16-byte tag)     | WebCrypto `crypto.subtle` (`AES-GCM`, 256-bit)                                   |
| `@vaultkey/core` | V3 asymmetric keypair (future vault sharing)            | `libsodium-wrappers-sumo` (`crypto_box_keypair`, X25519)                         |
| `apps/desktop`   | Local AEAD, HKDF, Argon2id, memory zeroing              | RustCrypto (`chacha20poly1305`, `aes-gcm`, `argon2`, `hkdf`, `sha2`) + `zeroize` |
| `apps/desktop`   | Device-bound secret sealing                             | Win32 DPAPI (`CryptProtectData`) + Windows Credential Manager (`keyring`)        |
| `apps/server`    | `AuthKey` verification hash at rest                     | `argon2` (`argon2id`, 64 MiB, 3 iterations, 1 thread)                            |
| `apps/server`    | 2FA TOTP secrets at rest, CSRF HMAC, prelogin fake salt | `node:crypto` (`aes-256-gcm` via `APP_ENCRYPTION_KEY`, HMAC-SHA256)              |

---

## 3. Trust Boundaries & Threat Model

### Trust Boundaries

1. **Client Device Boundary (`apps/web`, `apps/desktop`):** Trusted while unlocked and uncompromised. Holds plaintext `VaultKey` and decrypted vault items strictly in volatile memory while unlocked, zeroing buffers on lock (`Uint8Array.fill(0)` / `sodium.memzero` in TypeScript; `Zeroize` / `ZeroizeOnDrop` in Rust). Offline caches (`IndexedDB` on web, `SQLite` on desktop) store only ciphertext envelopes and sync metadata.
2. **Transport Boundary (TLS / HTTPS):** Required in production to protect `AuthKey`, JWT access tokens, `HttpOnly` refresh cookies, CSRF tokens, and WebAuthn ceremonies from passive eavesdropping or active MITM injection.
3. **Server & Database Boundary (`apps/server`, PostgreSQL / Supabase):** Untrusted for vault secrecy (zero-knowledge), trusted only for authentication enforcement, rate limiting, optimistic revision checks, session revocation, and opaque ciphertext persistence. When deployed on Supabase PostgreSQL, [`apps/server/prisma/supabase-rls.sql`](../apps/server/prisma/supabase-rls.sql) enables Row Level Security on all 16 tables and revokes `anon`/`authenticated` PostgREST grants so no table is exposed via Supabase's public Data API, while client-derived `AuthKey` login guarantees the master password is never sent to any managed auth service.
4. **External Adapter Boundary (`HIBP`, `Favicon`, `SMTP`):** Untrusted third parties. HIBP receives only the first 5 hex characters of an item password's SHA-1 hash (`GET /api/v1/security/hibp/:prefix`) with user auth headers stripped. Favicon fetches validate public hostnames and block private/loopback/link-local/CGNAT IPs (SSRF protection).

### Threat Actors Considered

- **Database / Backup Compromise or Curious Server Operator:** Cannot decrypt items, folders, tags, vault names, or private keys; cannot recover Master Password from `auth_key_hash` (double-hardened: Argon2id on client -> HKDF -> Argon2id on server).
- **Account Enumeration / Brute-Force Attacker:** Mitigated via deterministic HMAC-backed fake `prelogin` salts for unknown emails, constant-work dummy Argon2id verification on missing users, `/auth/*` rate limiting, and 15-minute lockout after 5 consecutive failures.
- **Refresh Token Theft / Replay:** Mitigated via opaque 256-bit refresh tokens stored as SHA-256 hashes, single-use rotation, and automatic revocation of the entire token family and session (`TOKEN_REUSE_DETECTED`) upon replay.
- **CSRF & XSS / Clickjacking Hardening:** Web uses `HttpOnly; SameSite=Strict` refresh cookie paired with HMAC-signed double-submit `vk_csrf` / `X-CSRF-Token`, strict CSP (`frame-ancestors 'none'`, `object-src 'none'`), `X-Frame-Options: DENY`, and `Referrer-Policy: no-referrer`.
- **Shoulder Surfing / Local Unattended Access:** Masked secrets by default, inactivity auto-lock, Windows lock/sleep event listener (`WTS_SESSION_LOCK`, `PBT_APMSUSPEND`), optional `WDA_EXCLUDEFROMCAPTURE` screen-capture protection, and SHA-256 digest-checked 30-second clipboard auto-clear.

---

## 4. What the Server & Database Can and Cannot See

| Data / Artifact                                                                          | Stored / Visible on Server & DB? | Notes                                                                                                                         |
| :--------------------------------------------------------------------------------------- | :------------------------------- | :---------------------------------------------------------------------------------------------------------------------------- |
| Master Password                                                                          | **Never**                        | Never leaves the client; never logged.                                                                                        |
| `MasterKey`, `VaultKey`, `RecoveryKey`                                                   | **Never**                        | Client-only; server stores only AEAD-wrapped blobs (`wrapped_vault_key`, `wrapped_vault_key_by_recovery`).                    |
| Item titles, URLs, usernames, passwords, notes                                           | **Never (Ciphertext only)**      | Encrypted inside `items.encrypted_blob` + `item_versions.encrypted_blob`.                                                     |
| Card numbers, CVC, PIN, identity PII, Wi-Fi keys, license keys                           | **Never (Ciphertext only)**      | Encrypted inside `items.encrypted_blob`.                                                                                      |
| TOTP secrets (`otpauth://`), custom fields, favorites, item-tag links                    | **Never (Ciphertext only)**      | `tagIds` and `favorite` are inside `items.encrypted_blob` (no `item_tags` join table).                                        |
| Folder names, Tag names, Vault names                                                     | **Never (Ciphertext only)**      | Encrypted in `folders.encrypted_name`, `tags.encrypted_name`, `vaults.encrypted_name`.                                        |
| `AuthKey` plaintext                                                                      | **Never persisted**              | Sent over TLS during auth/password change; hashed with Argon2id (`auth.auth_key_hash`); redacted from Pino logs.              |
| Account email & locale                                                                   | **Yes (Plaintext)**              | Used for account lookup, login alerts, and UI locale (`users` table). Hard-deleted on account deletion.                       |
| KDF parameters & user salt                                                               | **Yes (Plaintext)**              | Publicly returned on `/prelogin` so the client can derive `MasterKey` and `AuthKey`.                                          |
| Item/Folder/Tag UUIDs, `type`, `folderId`, `parentId`, `revision`, `syncSeq`, timestamps | **Yes (Plaintext metadata)**     | Required for incremental `/sync`, `409 REVISION_CONFLICT`, 30-day trash purge, and AEAD AAD binding.                          |
| Session device name, platform, user-agent, hashed IP (`ip_hash`)                         | **Yes (Metadata)**               | Used for session management UI and security alerts; IPs are SHA-256 HMAC hashed.                                              |
| Account 2FA TOTP secret & WebAuthn public keys                                           | **Yes (Server-managed)**         | Account login 2FA TOTP secret is encrypted at rest with `APP_ENCRYPTION_KEY` (AES-256-GCM); backup codes are Argon2id-hashed. |

---

## 5. Known Limitations & Remaining Risks

1. **Compromised Client / XSS (Web):** As with any browser-based zero-knowledge application, if an attacker injects malicious JavaScript (XSS) or compromises the web server serving `index.html`/JS bundles, or installs a malicious browser extension, they could capture the master password or `VaultKey` while unlocked. Strict CSP and self-hosted signed/pinned deployments mitigate, but cannot eliminate, browser endpoint risk. Prefer the signed Tauri desktop app for high-sensitivity workflows.
2. **JavaScript Heap & Garbage Collection Residency (Web):** JavaScript strings (such as decrypted password inputs or JSON serialization buffers) are immutable and managed by the V8/SpiderMonkey garbage collector; calling `Uint8Array.fill(0)` zeroes key byte arrays deterministically, whereas transient JS strings may linger in memory until GC collects them. The Rust Tauri backend mitigates this for native key handling via `zeroize`, though WebView2 DOM state still uses JS memory while unlocked.
3. **Metadata Leakage:** The server observes account email, vault/item/folder/tag counts, item `type` (`login`, `card`, etc.), `folderId` grouping, creation/update/deletion timestamps, sync frequency, and session activity.
4. **Local Privileged Attacker / Memory Forensics:** An attacker with root/Administrator privileges or a debugger attached to a running, **unlocked** desktop process can read decrypted secrets from RAM. Windows Hello quick-unlock additionally relies on Windows Credential Manager + current-user DPAPI, meaning an attacker with live execution inside the user's unlocked Windows session while the app has already been master-unlocked could invoke DPAPI; VaultKey mitigates unattended reboot risks by enforcing Master Password entry on every cold launch, after N days (default 7), or after 3 failed Hello prompts.
5. **Tauri Capabilities, Code Signing & Updater Trust:** Local builds use placeholder updater keys and `certificateThumbprint: null`. Production distribution MUST enable OS Authenticode signing and generate/protect real updater signing keys to prevent supply-chain or binary-tampering attacks.
6. **External Network Side Channels:** Enabling `HIBP_MODE=live` or `FAVICON_MODE=live` causes the server to contact `api.pwnedpasswords.com` (with 5-char SHA-1 prefixes) or target website origins (revealing to the VaultKey server which domains a user requests icons for). Keep both disabled (`mock`) or host internally if metadata minimization is paramount.
7. **Account Deletion & Backups:** `DELETE /api/v1/auth/account` hard-deletes the user and cascades across PostgreSQL immediately, but historical database backups retain encrypted ciphertext until backup retention expires.

---

## 6. Independent Audit Recommendation

Before any public release, hosted service launch, or production distribution:

1. Commission an **independent third-party cryptographic and application security audit** covering:
   - `@vaultkey/core` key derivation, domain separation (`HKDF` info strings, AEAD AAD bindings), nonce uniqueness, and buffer zeroization.
   - `apps/server` authentication state machines (prelogin timing/enumeration parity, MFA challenge atomicity, refresh token reuse revocation, CSRF, WebAuthn origin/RP ID verification, SSRF protections).
   - `apps/desktop` Rust IPC surface, DPAPI + Windows Hello restart/expiry invariants, SQLite cache boundaries, and updater signature verification.
2. Remediate all critical/high findings and establish a reproducible release-signing & dependency vulnerability monitoring pipeline before onboarding real users.
