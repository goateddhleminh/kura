import type { LoginItem, VaultItem } from "@vaultkey/core";
import { AnimatePresence, motion } from "framer-motion";
import {
  Clock,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  Folder as FolderIcon,
  KeyRound,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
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
import { cn } from "../components/cn.js";
import { useTranslation } from "../i18n/I18nProvider.js";
import type { ClipboardStatus, FaviconAdapter, UiStyle } from "../platform/types.js";
import { ConflictBanner } from "./ConflictBanner.js";
import { ItemIcon } from "./ItemIcon.js";
import { ItemImagesGallery } from "./ItemImagesSection.js";
import {
  isSafeExternalUrl,
  type DecryptedFolderEntry,
  type DecryptedItemEntry,
  type DecryptedTagEntry,
  type ItemSecurityStatus,
} from "./types.js";

export interface ItemDetailProps {
  entry: DecryptedItemEntry | null;
  allItems: DecryptedItemEntry[];
  folders: DecryptedFolderEntry[];
  tags: DecryptedTagEntry[];
  clipboardStatus: ClipboardStatus;
  faviconAdapter?: FaviconAdapter;
  uiStyle?: UiStyle;
  securityStatus?: ItemSecurityStatus;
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

/**
 * Character-class colored mono rendering for revealed secrets so digits (0 vs O)
 * and symbols stand out cleanly without changing the underlying clipboard string.
 */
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
  uiStyle?: UiStyle;
  onCopy?: () => Promise<void> | void;
}

function FieldRow({
  label,
  value,
  secret = false,
  href,
  multiline = false,
  uiStyle = "classic",
  onCopy,
}: FieldRowProps) {
  const { t } = useTranslation();
  const [revealed, setRevealed] = useState(false);

  if (!value) return null;

  const isMinimal = uiStyle === "minimal";
  const isGlass = uiStyle === "glass";

  return (
    <div
      className={cn(
        "group grid grid-cols-1 items-start gap-2 border-b py-3.5 transition-colors duration-150 last:border-b-0 sm:grid-cols-[136px_1fr_auto] sm:items-center sm:gap-3.5",
        isGlass ? "border-white/12" : "border-[var(--vk-border)]",
      )}
    >
      <div
        className={cn(
          isMinimal || isGlass
            ? "text-[12.5px] font-medium text-[var(--vk-fg-muted)]"
            : "text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--vk-fg-subtle)]",
        )}
      >
        {label}
      </div>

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
  uiStyle = "classic",
  securityStatus,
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
  const isMinimal = uiStyle === "minimal";
  const isGlass = uiStyle === "glass";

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

  const createdDateStr = new Date(item.createdAt).toLocaleDateString(
    locale === "vi" ? "vi-VN" : "en-GB",
    { day: "numeric", month: "short", year: "numeric" },
  );
  const updatedDateStr = new Date(item.updatedAt).toLocaleDateString(
    locale === "vi" ? "vi-VN" : "en-GB",
    { day: "numeric", month: "short", year: "numeric" },
  );

  const showSeparateNotesBlock = (isMinimal || isGlass) && Boolean(item.note);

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

        {/* Glass Top Action Bar (Apple Passwords style) */}
        {isGlass ? (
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
              <Star
                className={item.favorite ? "h-4 w-4 fill-amber-400 text-amber-400" : "h-4 w-4"}
              />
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
        ) : null}

        {/* Item Header */}
        <div
          className={cn(
            "flex items-start justify-between gap-3",
            isGlass
              ? "vk-glass-card rounded-2xl p-5"
              : isMinimal
                ? "pb-1"
                : "border-b border-[var(--vk-border)] pb-5",
          )}
        >
          <div className="flex min-w-0 flex-1 items-start gap-3.5">
            <ItemIcon item={item} faviconAdapter={faviconAdapter} size="md" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="break-words text-[22px] font-semibold tracking-[-0.02em] text-[var(--vk-fg)]">
                  {item.name}
                </h2>
                {!isMinimal && !isGlass ? <Badge>{t(`vault.itemTypes.${item.type}`)}</Badge> : null}
              </div>
              {isMinimal || isGlass ? (
                <p className="mt-0.5 text-xs text-[var(--vk-fg-muted)]">
                  {isGlass
                    ? `${locale === "vi" ? "Cập nhật" : "Last modified"} ${updatedDateStr}`
                    : `${t(`vault.itemTypes.${item.type}`)}, ${locale === "vi" ? "đã lưu" : "saved"} ${createdDateStr}`}
                </p>
              ) : null}
              {folderName || itemTags.length > 0 ? (
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--vk-fg-muted)]">
                  {folderName ? (
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px]",
                        isGlass
                          ? "border border-white/15 bg-white/10 text-white/85"
                          : "border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)]",
                      )}
                    >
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

          {!isGlass ? (
            <div className="flex items-center gap-1.5">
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
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("vault.favoriteToggle")}
                onClick={() => void onToggleFavorite(entry)}
                className={isMinimal ? "rounded-full border border-[var(--vk-border)]" : undefined}
              >
                <motion.span
                  key={String(item.favorite)}
                  initial={{ scale: item.favorite ? 0.7 : 0.95 }}
                  animate={{ scale: 1 }}
                  transition={SPRING_TACTILE}
                  className="inline-flex"
                >
                  <Star
                    className={item.favorite ? "h-4 w-4 fill-amber-400 text-amber-500" : "h-4 w-4"}
                  />
                </motion.span>
              </Button>
              {!entry.deletedAt ? (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onEdit(entry)}
                    className={isMinimal ? "rounded-full px-3.5" : undefined}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    {t("app.edit")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t("vault.moveToTrash")}
                    onClick={() => void onMoveToTrash(entry)}
                    className={
                      isMinimal ? "rounded-full border border-[var(--vk-border)]" : undefined
                    }
                  >
                    <Trash2 className="h-4 w-4 text-[var(--vk-danger)]" />
                  </Button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Encrypted Account Screenshots & Inventory Preview */}
        {item.images && item.images.length > 0 ? (
          <div className={isGlass ? "vk-glass-card rounded-2xl p-4" : undefined}>
            <ItemImagesGallery images={item.images} itemName={item.name} />
          </div>
        ) : null}

        {/* Secret Fields Container (Grouped Card for Minimal & Glass, Flat Ledger for Classic) */}
        <div
          className={cn(
            isGlass
              ? "vk-glass-card rounded-2xl px-5 py-1"
              : isMinimal
                ? "rounded-2xl border border-[var(--vk-border)] bg-[var(--vk-bg-elevated)] px-5 py-1 shadow-[var(--vk-shadow-sm)]"
                : "mt-2",
          )}
        >
          {item.type === "login" ? (
            <>
              <FieldRow
                key={`${item.id}:username`}
                label={t("vault.fields.username")}
                value={item.username}
                uiStyle={uiStyle}
                onCopy={() => onCopySecret(t("vault.fields.username"), item.username)}
              />
              <FieldRow
                key={`${item.id}:password`}
                label={t("vault.fields.password")}
                value={item.password}
                secret
                uiStyle={uiStyle}
                onCopy={() => onCopySecret(t("vault.fields.password"), item.password)}
              />
              {item.totp && renderTotpSlot ? (
                <div className={isMinimal || isGlass ? "py-2" : undefined}>
                  {renderTotpSlot(item)}
                </div>
              ) : item.totp ? (
                <FieldRow
                  key={`${item.id}:totp`}
                  label={t("vault.fields.totp")}
                  value={item.totp}
                  secret
                  uiStyle={uiStyle}
                  onCopy={() => onCopySecret(t("vault.fields.totp"), item.totp ?? "")}
                />
              ) : null}
              {item.urls.map((url, idx) => (
                <FieldRow
                  key={`${item.id}:url:${url}-${idx}`}
                  label={`${t("vault.fields.urls")} ${item.urls.length > 1 ? idx + 1 : ""}`.trim()}
                  value={url}
                  href={url}
                  uiStyle={uiStyle}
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
            <div className="pt-5">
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

          {item.note && !showSeparateNotesBlock ? (
            <FieldRow
              key={`${item.id}:note`}
              label={t("vault.notes")}
              value={item.note}
              multiline
              uiStyle={uiStyle}
              onCopy={() => onCopySecret(t("vault.notes"), item.note)}
            />
          ) : null}
        </div>

        {/* UI 1 (Minimal) Password Health Banner — Latchkey style */}
        {isMinimal && item.type === "login" && item.password.length > 0 ? (
          <div
            className={cn(
              "flex items-center gap-3.5 rounded-2xl px-4 py-3.5",
              securityStatus?.weak
                ? "bg-[var(--vk-danger-soft)] text-[var(--vk-danger)]"
                : securityStatus && securityStatus.reusedCount > 0
                  ? "bg-[var(--vk-warning-soft)] text-[var(--vk-warning)]"
                  : "bg-[var(--vk-success-soft)] text-[var(--vk-success)]",
            )}
          >
            <div
              className={cn(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white",
                securityStatus?.weak
                  ? "bg-[var(--vk-danger)]"
                  : securityStatus && securityStatus.reusedCount > 0
                    ? "bg-[var(--vk-warning)]"
                    : "bg-[var(--vk-success)]",
              )}
            >
              {securityStatus?.weak || (securityStatus && securityStatus.reusedCount > 0) ? (
                <ShieldAlert className="h-4 w-4" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[13.5px] font-semibold">
                {securityStatus?.weak
                  ? locale === "vi"
                    ? "Mật khẩu yếu — nên cập nhật mạnh hơn"
                    : "Weak password — consider updating"
                  : securityStatus && securityStatus.reusedCount > 0
                    ? locale === "vi"
                      ? `Đang dùng trùng với ${securityStatus.reusedCount} tài khoản khác`
                      : `Reused across ${securityStatus.reusedCount} other account${securityStatus.reusedCount > 1 ? "s" : ""}`
                    : locale === "vi"
                      ? "Mật khẩu mạnh và duy nhất"
                      : "Strong, and only used here"}
              </p>
              <p className="mt-0.5 text-xs opacity-85">
                {item.password.length} {locale === "vi" ? "ký tự" : "characters"},{" "}
                {locale === "vi" ? "cập nhật" : "updated"} {updatedDateStr}
                {item.totp
                  ? locale === "vi"
                    ? ". Đã bật mã xác thực 2FA."
                    : ". Two-factor codes are on."
                  : "."}
              </p>
            </div>
          </div>
        ) : null}

        {/* Separate Notes Block (UI 1 Minimal & UI 2 Apple Glass) */}
        {showSeparateNotesBlock ? (
          <div className="space-y-2">
            <h3 className="px-1 text-xs font-semibold text-[var(--vk-fg)]">{t("vault.notes")}</h3>
            <div
              className={cn(
                "whitespace-pre-wrap break-words rounded-2xl p-4 text-[13.5px] leading-relaxed text-[var(--vk-fg)]",
                isGlass
                  ? "vk-glass-card"
                  : "border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)]",
              )}
            >
              {item.note}
            </div>
          </div>
        ) : null}

        {/* UI 2 (Apple Glass) Account Options Card */}
        {isGlass && !entry.deletedAt ? (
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

        {/* Activity / Verification Footer */}
        {isMinimal ? (
          <div className="space-y-2">
            <h3 className="px-1 text-xs font-semibold text-[var(--vk-fg)]">
              {locale === "vi" ? "Hoạt động" : "Activity"}
            </h3>
            <div className="divide-y divide-[var(--vk-border)] rounded-2xl border border-[var(--vk-border)] bg-[var(--vk-bg-elevated)] text-[13px]">
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="inline-flex items-center gap-2.5 text-[var(--vk-fg)]">
                  <Clock className="h-3.5 w-3.5 text-[var(--vk-fg-subtle)]" />
                  {locale === "vi" ? "Cập nhật lần cuối" : "Last updated"}
                </span>
                <span className="vk-tabular text-xs text-[var(--vk-fg-subtle)]">
                  {updatedDateStr}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="inline-flex items-center gap-2.5 text-[var(--vk-fg)]">
                  <KeyRound className="h-3.5 w-3.5 text-[var(--vk-fg-subtle)]" />
                  {locale === "vi" ? "Đã lưu vào kho" : "Saved to vault"}
                </span>
                <span className="vk-tabular text-xs text-[var(--vk-fg-subtle)]">
                  {createdDateStr}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="inline-flex items-center gap-2.5 text-[var(--vk-fg)]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[var(--vk-success)]" />
                  XChaCha20-Poly1305 · Rev {entry.revision}
                </span>
                <span className="text-xs font-medium text-[var(--vk-success)]">Zero-knowledge</span>
              </div>
            </div>
          </div>
        ) : (
          <div
            className={cn(
              "flex flex-wrap items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-[11px] text-[var(--vk-fg-subtle)] vk-tabular",
              isGlass
                ? "vk-glass-card"
                : "border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)]",
            )}
          >
            <div className="flex flex-wrap items-center gap-3">
              <span>XChaCha20-Poly1305</span>
              <span>•</span>
              <span className="font-medium text-[var(--vk-fg-muted)]">Rev {entry.revision}</span>
              <span>•</span>
              <span>Updated {new Date(item.updatedAt).toLocaleString()}</span>
            </div>
            <span className="font-medium text-[var(--vk-success)]">Zero-knowledge verified</span>
          </div>
        )}
      </div>
    </motion.div>
  );
}
