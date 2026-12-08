---
version: 1
slug: "src-vault-vaultshell-tsx"
primary_target: "src/vault/VaultShell.tsx"
related_targets: ["src/styles/tokens.css", "src/vault/ItemDetail.tsx", "src/auth/LoginForm.tsx"]
---

# Surface Brief — VaultKey Shared App UI

- **Scope:** Shared React UI (`packages/ui`) rendered across `apps/web` and `apps/desktop` (Tauri v2 Windows).
- **Visitor Mode:** Operate
- **Audience & Job:** Individuals and developers performing rapid daily secret retrieval (`Ctrl+K`, copy with 30s auto-clear, live TOTP), multi-client encrypted sync, Watchtower security checks, and NordPass/Bitwarden import/export in English and Vietnamese.
- **Constraints:** Preserve all functional wiring, Playwright `data-testid`s, keyboard shortcuts, EN/VI i18n, light + dark themes, and zero telemetry.

## Direction contract

- **THESIS:** Refined Native Vault — an impeccably proportioned 3-pane desktop password manager in neutral slate and crisp cobalt that refuses dark-neon cyber clichés, glassmorphism, and nested card boxes.
- **OWN-WORLD:** Neutral slate tonal ladder (`#f0f2f5` rail, `#f5f6f8` list, `#ffffff` detail ground in light; matte `#111317` / `#16191f` / `#1c2028` in dark), crisp 1px hairline dividers, `#2563eb` cobalt reserved strictly for primary actions and active selection, and flat hairline-ruled secret ledgers with color-coded mono character classes (`letters` ink, `digits` cobalt, `symbols` amber) and circular TOTP countdown rings.
- **STORY:** Users unlock into a calm, immediately scannable 3-pane vault where categories/folders sit on a quiet full-height rail, search and items occupy a crisp middle index, and secrets read clearly on a flat inspector sheet with one-click copy, live TOTP, version history, and unobtrusive Watchtower posture.
- **FIRST VIEWPORT:** Full-height 3-pane shell (`244px` left rail with VaultKey wordmark + sync pill + Views/Types/Folders/Tags + account footer; `336px` middle search-and-list column with `Ctrl+K` keycap + cobalt `+ New` action; fluid right workspace with a `52px` top underline-tab bar and flat hairline-ruled ItemDetail ledger).
- **FORM:** Refined Native Vault (canon standing exit, Round 2; `seed:a35beb92eacb987b`).
- **FINISH:** unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
