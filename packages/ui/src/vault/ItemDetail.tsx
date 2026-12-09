import type { LoginItem, VaultItem } from "@vaultkey/core";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowUpRight,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  Folder as FolderIcon,
  KeyRound,
  Link2,
  RotateCcw,
  Star,
  Tag as TagIcon,
  Trash2,
} from "lucide-react";
import React, { useState } from "react";
import {
  Badge,
  Button,
  EASE_OUT_EXPO,
  MorphCopyButton,
  SPRING_TACTILE,
  VaultTumblerEmblem,
} from "../components/index.js";
import { useTranslation } from "../i18n/I18nProvider.js";
import type { ClipboardStatus, FaviconAdapter } from "../platform/types.js";
import { ConflictBanner } from "./ConflictBanner.js";
import { ItemIcon } from "./ItemIcon.js";
import { ItemImagesGallery } from "./ItemImagesSection.js";
import { LoginMethodBadge, LoginMethodIcon } from "./LoginMethodBadge.js";
import {
  getLoginMethodMeta,
  isSafeExternalUrl,
  isSsoLoginMethod,
  type DecryptedFolderEntry,
  type DecryptedItemEntry,
  type DecryptedTagEntry,
} from "./types.js";

export interface ItemDetailProps {
  entry: DecryptedItemEntry | null;
  allItems: DecryptedItemEntry[];
  folders: DecryptedFolderEntry[];
  tags: DecryptedTagEntry[];
  clipboardStatus: ClipboardStatus;
  faviconAdapter?: FaviconAdapter;
  onSelectItem?: (id: string) => void;
  onCopySecret: (label: string, value: string) => Promise<void> | void;
  onToggleFavorite: (entry: DecryptedItemEntry) => Promise<void> | void;
  onEdit: (entry: DecryptedItemEntry) => void;
  onMoveToTrash: (entry: DecryptedItemEntry) => Promise<void> | void;
  onRestore: (entry: DecryptedItemEntry) => Promise<void> | void;
  onPermanentDelete: (entry: DecryptedItemEntry) => Promise<void> | void;
  onKeepConflictBoth: (item: VaultItem) => Promise<void> | void;
  onDiscardConflictCopy: (item: VaultItem) => Promise<void> | void;
  renderTotpSlot?: (item: LoginItem) => React.ReactNode;
  renderVersionHistorySlot?: (entry: DecryptedItemEntry) => React.ReactNode;
}

function SecretCharacters({ value }: { value: string }) {
  return (
    <span className="vk-mono break-all text-[13.5px] leading-relaxed">
      {Array.from(value).map((ch, idx) => {
        if (ch >= "0" && ch <= "9") {
          return (
            <span key={idx} className="font-medium text-[var(--vk-pw-digit)]">
              {ch}
            </span>
          );
        }
        if (/[^a-zA-Z0-9\s]/.test(ch)) {
          return (
            <span key={idx} className="font-medium text-[var(--vk-pw-symbol)]">
              {ch}
            </span>
          );
        }
        return <React.Fragment key={idx}>{ch}</React.Fragment>;
      })}
    </span>
  );
}

interface FieldRowProps {
  label: string;
  value: string;
  secret?: boolean;
  href?: string;
  multiline?: boolean;
  onCopy?: () => Promise<void> | void;
}

function FieldRow({
  label,
  value,
  secret = false,
  href,
  multiline = false,
  onCopy,
}: FieldRowProps) {
  const { t } = useTranslation();
  const [revealed, setRevealed] = useState(false);

  if (!value) return null;

  return (
    <div className="group grid grid-cols-1 items-start gap-2 border-b border-white/12 py-3.5 transition-colors duration-150 last:border-b-0 sm:grid-cols-[136px_1fr_auto] sm:items-center sm:gap-3.5">
      <div className="text-[12.5px] font-medium text-[var(--vk-fg-muted)]">{label}</div>

      <div className="min-w-0">
        {multiline ? (
          <div className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-[var(--vk-fg)]">
            {value}
          </div>
        ) : secret ? (
          <AnimatePresence mode="wait" initial={false}>
            {revealed ? (
              <motion.div
                key="revealed"
                initial={{ opacity: 0, filter: "blur(5px)", scale: 0.985 }}
                animate={{ opacity: 1, filter: "blur(0px)", scale: 1 }}
                exit={{ opacity: 0, filter: "blur(4px)", scale: 0.99 }}
                transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
              >
                <SecretCharacters value={value} />
              </motion.div>
            ) : (
              <motion.span
                key="masked"
                initial={{ opacity: 0, filter: "blur(4px)" }}
                animate={{ opacity: 1, filter: "blur(0px)" }}
                exit={{ opacity: 0, filter: "blur(4px)" }}
                transition={{ duration: 0.14, ease: EASE_OUT_EXPO }}
                className="vk-mono inline-block text-sm tracking-[0.18em] text-[var(--vk-fg-muted)]"
              >
                {"•".repeat(Math.min(16, Math.max(8, value.length)))}
              </motion.span>
            )}
          </AnimatePresence>
        ) : (
          <div className="break-all text-[13.5px] text-[var(--vk-fg)]">{value}</div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {secret ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-label={revealed ? t("app.hide") : t("app.reveal")}
            onClick={() => setRevealed((v) => !v)}
          >
            {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </Button>
        ) : null}
        {href && isSafeExternalUrl(href) ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("vault.openUrl")}
            title={t("vault.openUrl")}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--vk-fg-muted)] transition-[color,background-color,transform] duration-150 hover:bg-[var(--vk-surface-hover)] hover:text-[var(--vk-fg)] active:scale-[0.95]"
          >
            <ExternalLink className="h-4 w-4" />
          </a>
        ) : null}
        {onCopy ? (
          <MorphCopyButton onCopy={onCopy} ariaLabel={`${t("app.copy")} ${label}`} />
        ) : null}
      </div>
    </div>
  );
}

export function ItemDetail({
  entry,
  allItems,
  folders,
  tags,
  clipboardStatus,
  faviconAdapter,
  onSelectItem,
  onCopySecret,
  onToggleFavorite,
  onEdit,
  onMoveToTrash,
  onRestore,
  onPermanentDelete,
  onKeepConflictBoth,
  onDiscardConflictCopy,
  renderTotpSlot,
  renderVersionHistorySlot,
}: ItemDetailProps) {
  const { t, locale } = useTranslation();

  if (!entry) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
        className="flex h-full items-center justify-center p-8 text-center"
      >
        <div className="max-w-sm space-y-4">
          <div className="mx-auto flex justify-center">
            <VaultTumblerEmblem size={46} />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium text-[var(--vk-fg)]">{t("vault.selectItemPrompt")}</p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1 text-xs text-[var(--vk-fg-subtle)]">
            <span className="inline-flex items-center gap-1.5">
              <kbd className="vk-mono rounded border border-[var(--vk-border-strong)] bg-[var(--vk-bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--vk-fg-muted)]">
                Ctrl+K
              </kbd>
              <span>{t("app.search")}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <kbd className="vk-mono rounded border border-[var(--vk-border-strong)] bg-[var(--vk-bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--vk-fg-muted)]">
                Ctrl+N
              </kbd>
              <span>{t("vault.newItem")}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <kbd className="vk-mono rounded border border-[var(--vk-border-strong)] bg-[var(--vk-bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--vk-fg-muted)]">
                Ctrl+L
              </kbd>
              <span>{t("auth.lockVault")}</span>
            </span>
          </div>
        </div>
      </motion.div>
    );
  }

  const { item } = entry;
  const folderName = item.folderId
    ? folders.find((f) => f.folder.id === item.folderId)?.folder.name
    : null;
  const itemTags = item.tagIds
    .map((id) => tags.find((tg) => tg.tag.id === id)?.tag)
    .filter((tg): tg is NonNullable<typeof tg> => Boolean(tg));

  const originalConflictItem = item.conflictOf
    ? allItems.find((e) => e.item.id === item.conflictOf)?.item
    : undefined;

  const updatedDateStr = new Date(item.updatedAt).toLocaleDateString(
    locale === "vi" ? "vi-VN" : "en-GB",
    { day: "numeric", month: "short", year: "numeric" },
  );

  const loginSsoMethod =
    item.type === "login" && isSsoLoginMethod(item.loginMethod) ? item.loginMethod : undefined;
  const loginMethodMeta = getLoginMethodMeta(loginSsoMethod);

  const linkedAccountEntry =
    item.type === "login" && item.linkedAccountId
      ? (allItems.find(
          (e): e is DecryptedItemEntry & { item: LoginItem } =>
            !e.deletedAt && e.item.type === "login" && e.item.id === item.linkedAccountId,
        ) ?? null)
      : null;

  const referencingEntries =
    item.type === "login"
      ? allItems.filter(
          (e): e is DecryptedItemEntry & { item: LoginItem } =>
            !e.deletedAt && e.item.type === "login" && e.item.linkedAccountId === item.id,
        )
      : [];

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
      className="h-full overflow-y-auto px-5 py-6 lg:px-9"
    >
      <div className="mx-auto max-w-2xl space-y-5">
        {entry.deletedAt ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--vk-danger)]/35 bg-[var(--vk-danger-soft)] p-4">
            <div>
              <h3 className="text-sm font-semibold text-[var(--vk-fg)]">
                {t("vault.trashBannerTitle")}
              </h3>
              <p className="mt-0.5 text-xs text-[var(--vk-fg-muted)]">
                {t("vault.trashBannerDescription")}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => void onRestore(entry)}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {t("vault.restoreItem")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="danger"
                onClick={() => void onPermanentDelete(entry)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {t("vault.deletePermanently")}
              </Button>
            </div>
          </div>
        ) : null}

        {item.conflictOf ? (
          <ConflictBanner
            conflictItem={item}
            originalItem={originalConflictItem}
            onKeepBoth={onKeepConflictBoth}
            onDiscardCopy={onDiscardConflictCopy}
          />
        ) : null}

        {/* Glass Top Action Bar */}
        <div className="flex items-center justify-end gap-2">
          <AnimatePresence>
            {clipboardStatus.active ? (
              <motion.div
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.92 }}
                transition={SPRING_TACTILE}
              >
                <Badge variant="accent" data-testid="clipboard-countdown">
                  {t("vault.clipboardCountdown", {
                    seconds: clipboardStatus.remainingSeconds,
                  })}
                </Badge>
              </motion.div>
            ) : null}
          </AnimatePresence>
          <button
            type="button"
            aria-label={t("vault.favoriteToggle")}
            onClick={() => void onToggleFavorite(entry)}
            className="vk-glass-pill flex h-8 w-8 items-center justify-center rounded-full text-white active:scale-[0.94] cursor-pointer"
          >
            <Star className={item.favorite ? "h-4 w-4 fill-amber-400 text-amber-400" : "h-4 w-4"} />
          </button>
          {!entry.deletedAt ? (
            <>
              <button
                type="button"
                onClick={() => onEdit(entry)}
                className="vk-glass-pill inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold text-white active:scale-[0.95] cursor-pointer"
              >
                <Edit3 className="h-3.5 w-3.5" />
                {t("app.edit")}
              </button>
              <button
                type="button"
                aria-label={t("vault.moveToTrash")}
                onClick={() => void onMoveToTrash(entry)}
                className="vk-glass-pill flex h-8 w-8 items-center justify-center rounded-full text-rose-300 active:scale-[0.94] cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </>
          ) : null}
        </div>

        {/* Frosted Glass Header Card */}
        <div className="vk-glass-card flex items-start gap-3.5 rounded-2xl p-5">
          <ItemIcon item={item} faviconAdapter={faviconAdapter} size="md" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="break-words text-[22px] font-semibold tracking-[-0.02em] text-[var(--vk-fg)]">
                {item.name}
              </h2>
              {loginSsoMethod ? <LoginMethodBadge method={loginSsoMethod} /> : null}
            </div>
            <p className="mt-0.5 text-xs text-[var(--vk-fg-muted)]">
              {locale === "vi" ? "Cập nhật" : "Last modified"} {updatedDateStr}
            </p>
            {folderName || itemTags.length > 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--vk-fg-muted)]">
                {folderName ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] text-white/85">
                    <FolderIcon className="h-3 w-3 opacity-75" />
                    {folderName}
                  </span>
                ) : null}
                {itemTags.map((tg) => (
                  <Badge key={tg.id} variant="muted" className="text-[11px]">
                    <TagIcon className="h-2.5 w-2.5" />
                    {tg.name}
                  </Badge>
                ))}
              </div>
            ) : null}
          </div>
        </div>

        {/* SSO Sign-in Method & Linked Provider Account Reference Card */}
        {loginSsoMethod ? (
          <div data-testid="sso-reference-card" className="vk-glass-card space-y-3 rounded-2xl p-4">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-white/12">
                <LoginMethodIcon method={loginSsoMethod} className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-semibold text-white">
                  {locale === "vi"
                    ? `Đăng nhập qua ${loginMethodMeta.labelVi}`
                    : `Signed in with ${loginMethodMeta.labelEn}`}
                </p>
                <p className="mt-0.5 text-xs text-white/70">
                  {locale === "vi"
                    ? `Tài khoản này dùng ${loginMethodMeta.shortLabel} để đăng nhập thay vì mật khẩu riêng của trang web.`
                    : `Uses your ${loginMethodMeta.shortLabel} account instead of a separate website password.`}
                </p>
              </div>
            </div>

            {linkedAccountEntry ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/15 bg-white/[0.07] p-3">
                <div className="flex min-w-0 items-center gap-3">
                  <ItemIcon item={linkedAccountEntry.item} faviconAdapter={faviconAdapter} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Link2 className="h-3 w-3 shrink-0 text-sky-300" />
                      <span className="truncate text-[13px] font-semibold text-white">
                        {linkedAccountEntry.item.name}
                      </span>
                    </div>
                    {linkedAccountEntry.item.username ? (
                      <p className="truncate text-xs text-white/70">
                        {linkedAccountEntry.item.username}
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {linkedAccountEntry.item.username ? (
                    <button
                      type="button"
                      onClick={() =>
                        void onCopySecret(
                          `${loginMethodMeta.shortLabel} Email`,
                          linkedAccountEntry.item.username,
                        )
                      }
                      className="vk-glass-pill inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium text-white active:scale-[0.95] cursor-pointer"
                    >
                      <Copy className="h-3 w-3" />
                      {locale === "vi" ? "Chép email" : "Copy email"}
                    </button>
                  ) : null}
                  {linkedAccountEntry.item.password ? (
                    <button
                      type="button"
                      onClick={() =>
                        void onCopySecret(
                          `${loginMethodMeta.shortLabel} Password`,
                          linkedAccountEntry.item.password,
                        )
                      }
                      className="vk-glass-pill inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium text-white active:scale-[0.95] cursor-pointer"
                    >
                      <KeyRound className="h-3 w-3" />
                      {locale === "vi" ? "Chép mật khẩu" : "Copy password"}
                    </button>
                  ) : null}
                  {onSelectItem ? (
                    <button
                      type="button"
                      data-testid="open-linked-account"
                      onClick={() => onSelectItem(linkedAccountEntry.item.id)}
                      className="vk-glass-pill inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold text-sky-200 active:scale-[0.95] cursor-pointer"
                    >
                      <span>{locale === "vi" ? "Mở tài khoản" : "Open account"}</span>
                      <ArrowUpRight className="h-3 w-3" />
                    </button>
                  ) : null}
                </div>
              </div>
            ) : !entry.deletedAt ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-white/18 bg-white/[0.04] px-3 py-2 text-xs text-white/65">
                <span>
                  {locale === "vi"
                    ? `Chưa liên kết tới tài khoản ${loginMethodMeta.shortLabel} nào trong kho.`
                    : `No ${loginMethodMeta.shortLabel} vault account linked yet.`}
                </span>
                <button
                  type="button"
                  onClick={() => onEdit(entry)}
                  className="shrink-0 font-semibold text-sky-300 hover:underline cursor-pointer"
                >
                  {locale === "vi" ? "Liên kết ngay →" : "Link account →"}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Encrypted Account Screenshots & Inventory Preview */}
        {item.images && item.images.length > 0 ? (
          <div className="vk-glass-card rounded-2xl p-4">
            <ItemImagesGallery images={item.images} itemName={item.name} />
          </div>
        ) : null}

        {/* Grouped Frosted Glass Secret Fields */}
        <div className="vk-glass-card rounded-2xl px-5 py-1">
          {item.type === "login" ? (
            <>
              <FieldRow
                key={`${item.id}:username`}
                label={t("vault.fields.username")}
                value={item.username}
                onCopy={() => onCopySecret(t("vault.fields.username"), item.username)}
              />
              <FieldRow
                key={`${item.id}:password`}
                label={t("vault.fields.password")}
                value={item.password}
                secret
                onCopy={() => onCopySecret(t("vault.fields.password"), item.password)}
              />
              {item.totp && renderTotpSlot ? (
                <div className="py-2">{renderTotpSlot(item)}</div>
              ) : item.totp ? (
                <FieldRow
                  key={`${item.id}:totp`}
                  label={t("vault.fields.totp")}
                  value={item.totp}
                  secret
                  onCopy={() => onCopySecret(t("vault.fields.totp"), item.totp ?? "")}
                />
              ) : null}
              {item.urls.map((url, idx) => (
                <FieldRow
                  key={`${item.id}:url:${url}-${idx}`}
                  label={`${t("vault.fields.urls")} ${item.urls.length > 1 ? idx + 1 : ""}`.trim()}
                  value={url}
                  href={url}
                  onCopy={() => onCopySecret("URL", url)}
                />
              ))}
            </>
          ) : null}

          {item.type === "card" ? (
            <>
              <FieldRow
                key={`${item.id}:cardholderName`}
                label={t("vault.fields.cardholderName")}
                value={item.cardholderName}
                onCopy={() => onCopySecret(t("vault.fields.cardholderName"), item.cardholderName)}
              />
              <FieldRow
                key={`${item.id}:cardNumber`}
                label={t("vault.fields.cardNumber")}
                value={item.cardNumber}
                secret
                onCopy={() => onCopySecret(t("vault.fields.cardNumber"), item.cardNumber)}
              />
              <FieldRow
                key={`${item.id}:expiry`}
                label={t("vault.fields.expiryMonth")}
                value={
                  item.expiryMonth && item.expiryYear
                    ? `${item.expiryMonth}/${item.expiryYear}`
                    : item.expiryMonth || item.expiryYear
                }
              />
              <FieldRow
                key={`${item.id}:cvc`}
                label={t("vault.fields.cvc")}
                value={item.cvc}
                secret
                onCopy={() => onCopySecret(t("vault.fields.cvc"), item.cvc)}
              />
              <FieldRow
                key={`${item.id}:pin`}
                label={t("vault.fields.pin")}
                value={item.pin}
                secret
                onCopy={() => onCopySecret(t("vault.fields.pin"), item.pin)}
              />
              <FieldRow
                key={`${item.id}:zipCode`}
                label={t("vault.fields.zipCode")}
                value={item.zipCode}
              />
            </>
          ) : null}

          {item.type === "note" ? (
            <FieldRow
              key={`${item.id}:content`}
              label={t("vault.fields.content")}
              value={item.content}
              multiline
              onCopy={() => onCopySecret(t("vault.fields.content"), item.content)}
            />
          ) : null}

          {item.type === "identity" ? (
            <>
              <FieldRow
                key={`${item.id}:fullName`}
                label={t("vault.fields.fullName")}
                value={item.fullName}
                onCopy={() => onCopySecret(t("vault.fields.fullName"), item.fullName)}
              />
              <FieldRow
                key={`${item.id}:email`}
                label={t("vault.fields.email")}
                value={item.email}
                onCopy={() => onCopySecret(t("vault.fields.email"), item.email)}
              />
              <FieldRow
                key={`${item.id}:phoneNumber`}
                label={t("vault.fields.phoneNumber")}
                value={item.phoneNumber}
                onCopy={() => onCopySecret(t("vault.fields.phoneNumber"), item.phoneNumber)}
              />
              <FieldRow
                key={`${item.id}:address1`}
                label={t("vault.fields.address1")}
                value={item.address1}
              />
              <FieldRow
                key={`${item.id}:address2`}
                label={t("vault.fields.address2")}
                value={item.address2}
              />
              <FieldRow
                key={`${item.id}:city`}
                label={t("vault.fields.city")}
                value={[item.city, item.state, item.zipCode].filter(Boolean).join(", ")}
              />
              <FieldRow
                key={`${item.id}:country`}
                label={t("vault.fields.country")}
                value={item.country}
              />
            </>
          ) : null}

          {item.type === "wifi" ? (
            <>
              <FieldRow
                key={`${item.id}:ssid`}
                label={t("vault.fields.ssid")}
                value={item.ssid}
                onCopy={() => onCopySecret(t("vault.fields.ssid"), item.ssid)}
              />
              <FieldRow
                key={`${item.id}:wifiPassword`}
                label={t("vault.fields.password")}
                value={item.password}
                secret
                onCopy={() => onCopySecret(t("vault.fields.password"), item.password)}
              />
              <FieldRow
                key={`${item.id}:securityType`}
                label={t("vault.fields.securityType")}
                value={item.securityType}
              />
            </>
          ) : null}

          {item.type === "license" ? (
            <>
              <FieldRow
                key={`${item.id}:softwareName`}
                label={t("vault.fields.softwareName")}
                value={item.softwareName}
              />
              <FieldRow
                key={`${item.id}:licenseKey`}
                label={t("vault.fields.licenseKey")}
                value={item.licenseKey}
                secret
                onCopy={() => onCopySecret(t("vault.fields.licenseKey"), item.licenseKey)}
              />
              <FieldRow
                key={`${item.id}:licensedTo`}
                label={t("vault.fields.licensedTo")}
                value={item.licensedTo}
              />
              <FieldRow
                key={`${item.id}:licenseEmail`}
                label={t("vault.fields.email")}
                value={item.email}
              />
              <FieldRow
                key={`${item.id}:version`}
                label={t("vault.fields.version")}
                value={item.version}
              />
              <FieldRow
                key={`${item.id}:expiresAt`}
                label={t("vault.fields.expiresAt")}
                value={item.expiresAt}
              />
            </>
          ) : null}

          {item.customFields.length > 0 ? (
            <div className="pt-4">
              <div className="mb-1 text-xs font-semibold text-[var(--vk-fg-muted)]">
                {t("vault.customFields")}
              </div>
              {item.customFields.map((cf) => (
                <FieldRow
                  key={`${item.id}:cf:${cf.id}`}
                  label={cf.label || "Field"}
                  value={cf.value}
                  secret={cf.type === "hidden"}
                  href={cf.type === "url" ? cf.value : undefined}
                  onCopy={() => onCopySecret(cf.label || "Field", cf.value)}
                />
              ))}
            </div>
          ) : null}
        </div>

        {/* Frosted Notes Card */}
        {item.note ? (
          <div className="space-y-2">
            <h3 className="px-1 text-xs font-semibold text-white/90">{t("vault.notes")}</h3>
            <div className="vk-glass-card whitespace-pre-wrap break-words rounded-2xl p-4 text-[13.5px] leading-relaxed text-[var(--vk-fg)]">
              {item.note}
            </div>
          </div>
        ) : null}

        {/* Reverse Backlinks: accounts that sign in using THIS provider account */}
        {referencingEntries.length > 0 ? (
          <div className="space-y-2" data-testid="used-by-accounts-card">
            <h3 className="px-1 text-xs font-semibold text-white/90">
              {locale === "vi"
                ? `Đang dùng để đăng nhập vào (${referencingEntries.length})`
                : `Used to sign in to (${referencingEntries.length})`}
            </h3>
            <div className="vk-glass-card divide-y divide-white/12 overflow-hidden rounded-2xl">
              {referencingEntries.map((refEntry) => (
                <button
                  key={refEntry.item.id}
                  type="button"
                  onClick={() => onSelectItem?.(refEntry.item.id)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-white/10 active:scale-[0.99] cursor-pointer"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <ItemIcon item={refEntry.item} faviconAdapter={faviconAdapter} />
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-white">
                        {refEntry.item.name}
                      </p>
                      <p className="truncate text-xs text-white/65">
                        {refEntry.item.urls[0] || refEntry.item.username}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <LoginMethodBadge method={refEntry.item.loginMethod} compact />
                    <ArrowUpRight className="h-3.5 w-3.5 text-white/55" />
                  </div>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {/* Frosted Account Options Card */}
        {!entry.deletedAt ? (
          <div className="space-y-2">
            <h3 className="px-1 text-xs font-semibold text-white/90">
              {locale === "vi" ? "Tùy chọn tài khoản" : "Account Options"}
            </h3>
            <div className="vk-glass-card divide-y divide-white/12 overflow-hidden rounded-2xl">
              <button
                type="button"
                onClick={() => onEdit(entry)}
                className="flex w-full items-center justify-between px-4 py-3 text-left text-[13.5px] font-medium text-white transition-colors hover:bg-white/10 active:scale-[0.99] cursor-pointer"
              >
                <span>
                  {item.type === "login" && !item.totp
                    ? locale === "vi"
                      ? "Thiết lập mã xác thực 2FA..."
                      : "Set Up Verification Code..."
                    : locale === "vi"
                      ? "Chỉnh sửa tài khoản & ảnh..."
                      : "Edit Account & Screenshots..."}
                </span>
                <Edit3 className="h-3.5 w-3.5 text-white/60" />
              </button>
              <button
                type="button"
                onClick={() => void onMoveToTrash(entry)}
                className="flex w-full items-center justify-between px-4 py-3 text-left text-[13.5px] font-medium text-rose-300 transition-colors hover:bg-white/10 active:scale-[0.99] cursor-pointer"
              >
                <span>{t("vault.moveToTrash")}</span>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : null}

        {renderVersionHistorySlot ? <div>{renderVersionHistorySlot(entry)}</div> : null}

        {/* Frosted Verification Footer */}
        <div className="vk-glass-card vk-tabular flex flex-wrap items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-[11px] text-[var(--vk-fg-subtle)]">
          <div className="flex flex-wrap items-center gap-3">
            <span>XChaCha20-Poly1305</span>
            <span>•</span>
            <span className="font-medium text-[var(--vk-fg-muted)]">Rev {entry.revision}</span>
            <span>•</span>
            <span>Updated {new Date(item.updatedAt).toLocaleString()}</span>
          </div>
          <span className="font-medium text-[var(--vk-success)]">Zero-knowledge verified</span>
        </div>
      </div>
    </motion.div>
  );
}
