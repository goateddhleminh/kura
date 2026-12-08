# Design System — VaultKey (`Refined Native Vault`)

<!-- impeccable:design-schema 1 -->

## Aesthetic Thesis

**Refined Native Vault** is an Operate-mode design system built for daily zero-knowledge credential management across web (`apps/web`) and Windows desktop (`apps/desktop` via Tauri v2). It replaces dark-neon glassmorphism and nested card boxes with a neutral slate tonal ladder, crisp `1px` hairline dividers, classic cobalt primary actions, and flat hairline-ruled secret ledgers inspired by native desktop utilities (1Password, Linear).

## Color Tokens

Source of truth: [`packages/ui/src/styles/tokens.css`](packages/ui/src/styles/tokens.css).

### Light Mode (Default)

| Token                  | Value     | Role                                         |
| :--------------------- | :-------- | :------------------------------------------- |
| `--vk-bg`              | `#ffffff` | Primary detail & inspector canvas            |
| `--vk-list-bg`         | `#f7f8fa` | Middle item-list column                      |
| `--vk-rail-bg`         | `#f0f2f5` | Full-height left navigation rail             |
| `--vk-bg-subtle`       | `#f5f6f8` | Secondary workspace & auth ground            |
| `--vk-surface-active`  | `#e4e8ef` | Active sidebar row background                |
| `--vk-selected-bg`     | `#eff6ff` | Selected item row background                 |
| `--vk-selected-border` | `#93c5fd` | Selected item row & accent badge border      |
| `--vk-border`          | `#e4e6eb` | Standard `1px` structural & ledger hairlines |
| `--vk-border-strong`   | `#cbd2dc` | Input, select, and secondary button borders  |
| `--vk-fg`              | `#111827` | Primary ink                                  |
| `--vk-fg-muted`        | `#4b5563` | Secondary text & subtitles                   |
| `--vk-fg-subtle`       | `#64748b` | Field labels, counts, metadata               |
| `--vk-accent`          | `#2563eb` | Primary CTA, active tab rule, focus ring     |
| `--vk-accent-hover`    | `#1d4ed8` | Primary CTA hover                            |
| `--vk-success`         | `#047857` | Healthy sync & Watchtower posture            |
| `--vk-warning`         | `#b45309` | Expiring TOTP, conflicts, weak/reused alerts |
| `--vk-danger`          | `#dc2626` | Destructive actions & breached passwords     |
| `--vk-pw-digit`        | `#1d4ed8` | Digit syntax tint inside revealed passwords  |
| `--vk-pw-symbol`       | `#b45309` | Symbol syntax tint inside revealed passwords |

### Dark Mode (`.dark` / `[data-theme="dark"]`)

| Token                | Value     | Role                               |
| :------------------- | :-------- | :--------------------------------- |
| `--vk-bg`            | `#12151a` | Primary detail canvas              |
| `--vk-list-bg`       | `#151920` | Middle item-list column            |
| `--vk-rail-bg`       | `#0f1216` | Left navigation rail               |
| `--vk-bg-subtle`     | `#1c212a` | Secondary workspace & auth ground  |
| `--vk-bg-elevated`   | `#171b22` | Elevated panels, dialogs, inputs   |
| `--vk-border`        | `#252b36` | Standard `1px` dividers            |
| `--vk-border-strong` | `#363f4f` | Control & input borders            |
| `--vk-fg`            | `#f1f5f9` | Primary ink                        |
| `--vk-accent`        | `#3b82f6` | Cobalt primary action & focus ring |

## Typography

- **UI Sans (`--vk-font-sans`):** `"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", sans-serif` (sentence case everywhere; no uppercase tracked eyebrows).
- **Secrets & Codes (`--vk-font-mono`):** `"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` with `font-variant-numeric: tabular-nums` (`vk-mono` / `vk-tabular`) strictly for passwords, recovery keys, TOTP codes, and keyboard shortcut keycaps.

## Layout & Component Grammar

- **3-Pane Master-Detail Shell (`VaultShell`):**
  - `52px` (`h-13`) top navigation chrome with left brand zone aligned to the `240px` sidebar border, bottom-bordered underline tabs (`Vault`, `Generator`, `Watchtower`, `Import / Export`, `Settings`), quiet online/offline badge, hairline `Sync now`, and `Lock vault`.
  - `240px` left rail (`Sidebar`) with sentence-case section labels, neutral active pill (`--vk-surface-active`), tabular counts, and pinned account/lock footer.
  - `332px` middle item list (`ItemList`) with `Ctrl+K` search, cobalt `+` primary button, subtle sort controls, and tinted cobalt selection state (`--vk-selected-bg` / `--vk-selected-border`).
  - Fluid right inspector (`ItemDetail`): flat horizontal hairline-ruled secret ledger (`grid-cols-[152px_1fr_auto]`) with zero nested cards, character-class colored password reveal, and circular SVG TOTP countdown ring (`TotpDisplay`).
- **Motion & Browser Surfaces:** Transitions limited strictly to `color`, `background-color`, `border-color`, `stroke-dashoffset`, and `width` (`150ms–250ms`; zero `transition-all`), full `prefers-reduced-motion: reduce` support, instant `:focus-visible` outlines, themed scrollbars, `caret-color`, and `::selection`.
