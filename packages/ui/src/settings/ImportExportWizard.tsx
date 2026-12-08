import {
  EncryptedEnvelopeSchema,
  deriveMasterAndAuthKeys,
  exportEncryptedVaultJson,
  exportItemsToPlainCsv,
  fromBase64Url,
  importEncryptedVaultJson,
  parseBitwardenJson,
  parseChromeEdgeCsv,
  parseFirefoxCsv,
  parseLastPassCsv,
  parseNordPassCsv,
  parseOnePassword1pux,
  parseOnePasswordCsv,
  unwrapVaultKey,
  zeroize,
  type Folder,
  type ImportResult,
  type ItemType,
  type SyncUserKeys,
  type Tag,
  type VaultItem,
} from "@vaultkey/core";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileArchive,
  FileSpreadsheet,
  FileUp,
  Lock,
  ShieldAlert,
  Upload,
} from "lucide-react";
import React, { useMemo, useRef, useState } from "react";
import { StrengthMeter } from "../auth/StrengthMeter.js";
import { cn } from "../components/cn.js";
import {
  Badge,
  Button,
  Card,
  Dialog,
  DialogContent,
  Input,
  Label,
  Select,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  useToast,
} from "../components/index.js";
import { useTranslation } from "../i18n/I18nProvider.js";
import type {
  DecryptedFolderEntry,
  DecryptedItemEntry,
  DecryptedTagEntry,
} from "../vault/types.js";

export type ImportFormat =
  | "nordpass"
  | "chrome"
  | "firefox"
  | "bitwarden"
  | "onepassword_csv"
  | "onepassword_1pux"
  | "lastpass"
  | "vaultkey_json";

export interface ImportExportWizardProps {
  vaultId: string;
  email: string;
  currentKeys: SyncUserKeys;
  items: DecryptedItemEntry[];
  folders: DecryptedFolderEntry[];
  tags: DecryptedTagEntry[];
  onImportVault: (payload: {
    folders: Folder[];
    tags: Tag[];
    items: VaultItem[];
  }) => Promise<{ folders: number; tags: number; items: number }>;
}

const ITEM_TYPES: ItemType[] = ["login", "card", "note", "identity", "wifi", "license"];

function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function remapImportedVaultIds(
  data: { folders: Folder[]; tags: Tag[]; items: VaultItem[] },
  targetVaultId: string,
): ImportResult {
  const folderIdMap = new Map<string, string>();
  for (const f of data.folders) {
    folderIdMap.set(f.id, globalThis.crypto.randomUUID());
  }

  const tagIdMap = new Map<string, string>();
  for (const tg of data.tags) {
    tagIdMap.set(tg.id, globalThis.crypto.randomUUID());
  }

  const folders: Folder[] = data.folders.map((f) => ({
    ...f,
    id: folderIdMap.get(f.id) ?? globalThis.crypto.randomUUID(),
    vaultId: targetVaultId,
    parentId: f.parentId ? (folderIdMap.get(f.parentId) ?? null) : null,
  }));

  const tags: Tag[] = data.tags.map((tg) => ({
    ...tg,
    id: tagIdMap.get(tg.id) ?? globalThis.crypto.randomUUID(),
    vaultId: targetVaultId,
  }));

  const items: VaultItem[] = data.items.map((item) => ({
    ...item,
    id: globalThis.crypto.randomUUID(),
    vaultId: targetVaultId,
    folderId: item.folderId ? (folderIdMap.get(item.folderId) ?? null) : null,
    tagIds: item.tagIds
      .map((tid) => tagIdMap.get(tid))
      .filter((tid): tid is string => Boolean(tid)),
  }));

  return {
    folders,
    tags,
    items,
    warnings: [],
    stats: {
      totalRows: items.length + folders.length,
      importedItems: items.length,
      createdFolders: folders.length,
      createdTags: tags.length,
      skippedRows: 0,
    },
  };
}

export function ImportExportWizard({
  vaultId,
  email,
  currentKeys,
  items,
  folders,
  tags,
  onImportVault,
}: ImportExportWizardProps) {
  const { t } = useTranslation();
  const { notify } = useToast();

  // Import state
  const [format, setFormat] = useState<ImportFormat>("nordpass");
  const [rawText, setRawText] = useState("");
  const [binaryFile, setBinaryFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [selectedFileInfo, setSelectedFileInfo] = useState<{ name: string; size: number } | null>(
    null,
  );
  const [importPassphrase, setImportPassphrase] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Encrypted JSON Export state
  const [exportPassphrase, setExportPassphrase] = useState("");
  const [exportPassphraseConfirm, setExportPassphraseConfirm] = useState("");
  const [encryptedExportError, setEncryptedExportError] = useState<string | null>(null);
  const [exportingEncrypted, setExportingEncrypted] = useState(false);

  // Plain CSV Export & Re-auth dialog state
  const [plainCsvDialogOpen, setPlainCsvDialogOpen] = useState(false);
  const [plainCsvAcknowledged, setPlainCsvAcknowledged] = useState(false);
  const [reauthPassword, setReauthPassword] = useState("");
  const [plainCsvError, setPlainCsvError] = useState<string | null>(null);
  const [exportingPlain, setExportingPlain] = useState(false);

  const activeItems = useMemo(() => items.filter((e) => !e.deletedAt).map((e) => e.item), [items]);
  const activeFolders = useMemo(
    () => folders.filter((e) => !e.deletedAt).map((e) => e.folder),
    [folders],
  );
  const activeTags = useMemo(() => tags.filter((e) => !e.deletedAt).map((e) => e.tag), [tags]);

  const previewCountsByType = useMemo(() => {
    const counts: Record<ItemType, number> = {
      login: 0,
      card: 0,
      note: 0,
      identity: 0,
      wifi: 0,
      license: 0,
    };
    if (!preview) return counts;
    for (const item of preview.items) {
      counts[item.type] += 1;
    }
    return counts;
  }, [preview]);

  const handleFileLoad = async (file: File) => {
    setImportError(null);
    setImportSuccess(null);
    setPreview(null);
    setSelectedFileInfo({ name: file.name, size: file.size });

    const lowerName = file.name.toLowerCase();
    if (lowerName.endsWith(".1pux")) {
      setFormat("onepassword_1pux");
      const buffer = await file.arrayBuffer();
      setBinaryFile({ name: file.name, bytes: new Uint8Array(buffer) });
      setRawText("");
      return;
    }

    if (lowerName.endsWith(".vaultkey.json")) {
      setFormat("vaultkey_json");
    } else if (lowerName.endsWith(".json") && format !== "vaultkey_json") {
      setFormat("bitwarden");
    }

    const text = await file.text();
    setBinaryFile(null);
    setRawText(text);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFileLoad(file);
    }
  };

  const handlePreviewImport = async () => {
    setImportError(null);
    setImportSuccess(null);
    setParsing(true);

    try {
      const options = { vaultId };
      let result: ImportResult;

      if (format === "onepassword_1pux") {
        if (!binaryFile) {
          throw new Error(
            rawText.trim()
              ? t("importExport.binaryPasteNotSupported")
              : t("importExport.emptyInputError"),
          );
        }
        result = parseOnePassword1pux(binaryFile.bytes, options);
      } else {
        if (!rawText.trim()) {
          throw new Error(t("importExport.emptyInputError"));
        }

        switch (format) {
          case "nordpass":
            result = parseNordPassCsv(rawText, options);
            break;
          case "chrome":
            result = parseChromeEdgeCsv(rawText, options);
            break;
          case "firefox":
            result = parseFirefoxCsv(rawText, options);
            break;
          case "bitwarden":
            result = parseBitwardenJson(rawText, options);
            break;
          case "onepassword_csv":
            result = parseOnePasswordCsv(rawText, options);
            break;
          case "lastpass":
            result = parseLastPassCsv(rawText, options);
            break;
          case "vaultkey_json": {
            if (!importPassphrase) {
              throw new Error(t("importExport.passphraseRequired"));
            }
            const decrypted = await importEncryptedVaultJson(rawText, importPassphrase);
            result = remapImportedVaultIds(decrypted, vaultId);
            break;
          }
        }
      }

      setPreview(result);
    } catch (err) {
      setPreview(null);
      setImportError(err instanceof Error ? err.message : t("app.error"));
    } finally {
      setParsing(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!preview) return;
    if (preview.items.length === 0 && preview.folders.length === 0 && preview.tags.length === 0) {
      setImportError(t("importExport.nothingToImport"));
      return;
    }

    setImportError(null);
    setImporting(true);
    try {
      const imported = await onImportVault({
        folders: preview.folders,
        tags: preview.tags,
        items: preview.items,
      });

      const msg = t("importExport.importSuccess", {
        items: imported.items,
        folders: imported.folders,
        tags: imported.tags,
      });
      setImportSuccess(msg);
      notify(msg, "success");
      setPreview(null);
      setRawText("");
      setBinaryFile(null);
      setSelectedFileInfo(null);
      setImportPassphrase("");
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    } catch (err) {
      setImportError(err instanceof Error ? err.message : t("app.error"));
    } finally {
      setImporting(false);
    }
  };

  const handleEncryptedJsonExport = async (e: React.FormEvent) => {
    e.preventDefault();
    setEncryptedExportError(null);

    if (!exportPassphrase) {
      setEncryptedExportError(t("importExport.exportPassphraseRequired"));
      return;
    }
    if (exportPassphrase !== exportPassphraseConfirm) {
      setEncryptedExportError(t("importExport.exportPassphraseMismatch"));
      return;
    }

    setExportingEncrypted(true);
    try {
      const payload = await exportEncryptedVaultJson(
        {
          items: activeItems,
          folders: activeFolders,
          tags: activeTags,
        },
        exportPassphrase,
      );
      const dateStr = new Date().toISOString().slice(0, 10);
      triggerFileDownload(
        `vaultkey-backup-${dateStr}.vaultkey.json`,
        JSON.stringify(payload, null, 2),
        "application/json;charset=utf-8",
      );
      setExportPassphrase("");
      setExportPassphraseConfirm("");
      notify(t("importExport.encryptedExportSuccess", { count: activeItems.length }), "success");
    } catch (err) {
      setEncryptedExportError(err instanceof Error ? err.message : t("app.error"));
    } finally {
      setExportingEncrypted(false);
    }
  };

  const handlePlainCsvExport = async (e: React.FormEvent) => {
    e.preventDefault();
    setPlainCsvError(null);

    if (!plainCsvAcknowledged) {
      setPlainCsvError(t("importExport.plainCsvAcknowledgeRequired"));
      return;
    }

    setExportingPlain(true);
    let derived: Awaited<ReturnType<typeof deriveMasterAndAuthKeys>> | null = null;
    let unwrappedVaultKey: Uint8Array | null = null;

    try {
      const salt = fromBase64Url(currentKeys.salt);
      derived = await deriveMasterAndAuthKeys(reauthPassword, salt, {
        algorithm: currentKeys.kdfAlgorithm,
        memoryKiB: currentKeys.kdfMemoryKiB,
        iterations: currentKeys.kdfIterations,
        parallelism: currentKeys.kdfParallelism,
      });
      const wrapped = EncryptedEnvelopeSchema.parse(JSON.parse(currentKeys.wrappedVaultKey));
      unwrappedVaultKey = await unwrapVaultKey(wrapped, derived.masterKey);

      const csv = exportItemsToPlainCsv(activeItems, activeFolders);
      const dateStr = new Date().toISOString().slice(0, 10);
      triggerFileDownload(`vaultkey-plain-${dateStr}.csv`, csv, "text/csv;charset=utf-8");

      setReauthPassword("");
      setPlainCsvAcknowledged(false);
      setPlainCsvDialogOpen(false);
      notify(t("importExport.plainCsvSuccess", { count: activeItems.length }), "success");
    } catch {
      setPlainCsvError(t("importExport.reauthFailed"));
    } finally {
      zeroize(derived?.masterKey, derived?.authKey, unwrappedVaultKey);
      setExportingPlain(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto p-5 sm:p-6">
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">{t("importExport.title")}</h2>
          <p className="mt-1 text-xs text-[var(--vk-fg-muted)]">{t("importExport.subtitle")}</p>
        </div>

        <Tabs defaultValue="import" className="space-y-4">
          <TabsList>
            <TabsTrigger value="import">
              <Upload className="mr-1.5 h-3.5 w-3.5" />
              {t("importExport.tabImport")}
            </TabsTrigger>
            <TabsTrigger value="export">
              <Download className="mr-1.5 h-3.5 w-3.5" />
              {t("importExport.tabExport")}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="import" className="space-y-4">
            <Card className="p-5 space-y-4">
              <div>
                <Label htmlFor="ie-format">{t("importExport.formatLabel")}</Label>
                <Select
                  id="ie-format"
                  value={format}
                  onChange={(e) => {
                    setFormat(e.target.value as ImportFormat);
                    setPreview(null);
                    setImportError(null);
                    setImportSuccess(null);
                  }}
                >
                  <option value="nordpass">{t("importExport.formats.nordpass")}</option>
                  <option value="chrome">{t("importExport.formats.chrome")}</option>
                  <option value="firefox">{t("importExport.formats.firefox")}</option>
                  <option value="bitwarden">{t("importExport.formats.bitwarden")}</option>
                  <option value="onepassword_csv">
                    {t("importExport.formats.onepassword_csv")}
                  </option>
                  <option value="onepassword_1pux">
                    {t("importExport.formats.onepassword_1pux")}
                  </option>
                  <option value="lastpass">{t("importExport.formats.lastpass")}</option>
                  <option value="vaultkey_json">{t("importExport.formats.vaultkey_json")}</option>
                </Select>
              </div>

              <div>
                <Label htmlFor="ie-file">{t("importExport.fileLabel")}</Label>
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  className={cn(
                    "flex flex-col items-center justify-center rounded-xl border border-dashed px-4 py-6 text-center transition-colors duration-150 cursor-pointer",
                    isDragging
                      ? "border-[var(--vk-accent)] bg-[var(--vk-accent-soft)]"
                      : "border-[var(--vk-border)] bg-[var(--vk-bg-subtle)]/50 hover:border-[var(--vk-border-strong)]",
                  )}
                >
                  {format === "onepassword_1pux" ? (
                    <FileArchive className="mb-2 h-7 w-7 text-[var(--vk-accent)]" />
                  ) : (
                    <FileUp className="mb-2 h-7 w-7 text-[var(--vk-accent)]" />
                  )}
                  <div className="text-sm font-medium">{t("importExport.dropzoneTitle")}</div>
                  <div className="mt-1 text-xs text-[var(--vk-fg-muted)]">
                    {t("importExport.dropzoneHint")}
                  </div>
                  {selectedFileInfo ? (
                    <Badge variant="accent" className="mt-3">
                      {t("importExport.selectedFile", {
                        name: selectedFileInfo.name,
                        size: selectedFileInfo.size,
                      })}
                    </Badge>
                  ) : null}
                  <input
                    ref={fileInputRef}
                    id="ie-file"
                    type="file"
                    accept=".csv,.json,.1pux"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        void handleFileLoad(file);
                      }
                    }}
                  />
                </div>
              </div>

              {format !== "onepassword_1pux" ? (
                <div>
                  <Label htmlFor="ie-paste">{t("importExport.pasteLabel")}</Label>
                  <Textarea
                    id="ie-paste"
                    rows={5}
                    value={rawText}
                    onChange={(e) => {
                      setRawText(e.target.value);
                      setBinaryFile(null);
                      setPreview(null);
                      setImportError(null);
                    }}
                    placeholder={t("importExport.pastePlaceholder")}
                    className="font-mono text-xs"
                  />
                </div>
              ) : null}

              {format === "vaultkey_json" ? (
                <div>
                  <Label htmlFor="ie-import-pass">{t("importExport.importPassphraseLabel")}</Label>
                  <Input
                    id="ie-import-pass"
                    type="password"
                    value={importPassphrase}
                    onChange={(e) => setImportPassphrase(e.target.value)}
                    placeholder={t("importExport.importPassphrasePlaceholder")}
                  />
                </div>
              ) : null}

              {importError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-[var(--vk-danger)]/30 bg-[var(--vk-danger-soft)] px-3.5 py-2.5 text-xs text-[var(--vk-danger)]"
                >
                  {importError}
                </div>
              ) : null}

              {importSuccess ? (
                <div className="flex items-center gap-2 rounded-xl border border-[var(--vk-accent)]/30 bg-[var(--vk-accent-soft)] px-3.5 py-2.5 text-xs text-[var(--vk-accent)]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{importSuccess}</span>
                </div>
              ) : null}

              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="secondary"
                  loading={parsing}
                  onClick={() => void handlePreviewImport()}
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  {t("importExport.previewAction")}
                </Button>
              </div>
            </Card>

            {preview ? (
              <Card className="p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-semibold">{t("importExport.previewTitle")}</h3>
                  {preview.stats.skippedRows > 0 ? (
                    <Badge variant="warning">
                      {t("importExport.previewSkipped", { count: preview.stats.skippedRows })}
                    </Badge>
                  ) : null}
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded-xl border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)]/50 p-3">
                    <div className="text-xs text-[var(--vk-fg-muted)]">
                      {t("importExport.previewItems")}
                    </div>
                    <div className="mt-1 text-xl font-semibold">{preview.items.length}</div>
                  </div>
                  <div className="rounded-xl border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)]/50 p-3">
                    <div className="text-xs text-[var(--vk-fg-muted)]">
                      {t("importExport.previewFolders")}
                    </div>
                    <div className="mt-1 text-xl font-semibold">{preview.folders.length}</div>
                  </div>
                  <div className="rounded-xl border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)]/50 p-3">
                    <div className="text-xs text-[var(--vk-fg-muted)]">
                      {t("importExport.previewTags")}
                    </div>
                    <div className="mt-1 text-xl font-semibold">{preview.tags.length}</div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {ITEM_TYPES.map((itemType) =>
                    previewCountsByType[itemType] > 0 ? (
                      <Badge key={itemType} variant="default">
                        {t(`vault.itemTypes.${itemType}`)}: {previewCountsByType[itemType]}
                      </Badge>
                    ) : null,
                  )}
                </div>

                {preview.warnings.length > 0 ? (
                  <div className="rounded-xl border border-[var(--vk-warning)]/30 bg-[var(--vk-warning-soft)] p-3 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--vk-warning)]">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      {t("importExport.warningsTitle", { count: preview.warnings.length })}
                    </div>
                    <ul className="max-h-36 overflow-y-auto space-y-1 text-xs text-[var(--vk-fg-muted)]">
                      {preview.warnings.map((w, idx) => (
                        <li key={idx}>
                          {w.row !== undefined ? `Row ${w.row}` : "General"}
                          {w.field ? ` (${w.field})` : ""}: {w.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setPreview(null)}
                    disabled={importing}
                  >
                    {t("app.cancel")}
                  </Button>
                  <Button
                    type="button"
                    loading={importing}
                    disabled={
                      preview.items.length === 0 &&
                      preview.folders.length === 0 &&
                      preview.tags.length === 0
                    }
                    onClick={() => void handleConfirmImport()}
                  >
                    {importing
                      ? t("importExport.importing")
                      : t("importExport.confirmImport", { count: preview.items.length })}
                  </Button>
                </div>
              </Card>
            ) : null}
          </TabsContent>

          <TabsContent value="export" className="space-y-4">
            <div className="text-xs text-[var(--vk-fg-muted)]">
              {t("importExport.activeVaultCount", {
                items: activeItems.length,
                folders: activeFolders.length,
                tags: activeTags.length,
              })}
            </div>

            <Card className="p-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--vk-accent-soft)] text-[var(--vk-accent)]">
                  <Lock className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-base font-semibold">
                    {t("importExport.encryptedExportTitle")}
                  </h3>
                  <p className="mt-0.5 text-xs text-[var(--vk-fg-muted)]">
                    {t("importExport.encryptedExportDescription")}
                  </p>
                </div>
              </div>

              <form onSubmit={(e) => void handleEncryptedJsonExport(e)} className="space-y-4">
                <div>
                  <Label htmlFor="ie-export-pass">{t("importExport.exportPassphraseLabel")}</Label>
                  <Input
                    id="ie-export-pass"
                    type="password"
                    required
                    value={exportPassphrase}
                    onChange={(e) => setExportPassphrase(e.target.value)}
                  />
                  <StrengthMeter
                    password={exportPassphrase}
                    userInputs={[email]}
                    className="mt-2"
                  />
                </div>

                <div>
                  <Label htmlFor="ie-export-pass-confirm">
                    {t("importExport.exportPassphraseConfirmLabel")}
                  </Label>
                  <Input
                    id="ie-export-pass-confirm"
                    type="password"
                    required
                    value={exportPassphraseConfirm}
                    onChange={(e) => setExportPassphraseConfirm(e.target.value)}
                  />
                </div>

                {encryptedExportError ? (
                  <div
                    role="alert"
                    className="rounded-xl border border-[var(--vk-danger)]/30 bg-[var(--vk-danger-soft)] px-3.5 py-2.5 text-xs text-[var(--vk-danger)]"
                  >
                    {encryptedExportError}
                  </div>
                ) : null}

                <div className="flex justify-end">
                  <Button type="submit" loading={exportingEncrypted}>
                    <Download className="h-4 w-4" />
                    {exportingEncrypted
                      ? t("importExport.exporting")
                      : t("importExport.downloadEncryptedJson")}
                  </Button>
                </div>
              </form>
            </Card>

            <Card className="border-[var(--vk-danger)]/30 p-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--vk-danger-soft)] text-[var(--vk-danger)]">
                  <ShieldAlert className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-[var(--vk-danger)]">
                    {t("importExport.plainCsvTitle")}
                  </h3>
                  <p className="mt-0.5 text-xs text-[var(--vk-fg-muted)]">
                    {t("importExport.plainCsvDescription")}
                  </p>
                </div>
              </div>

              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="danger"
                  onClick={() => {
                    setPlainCsvError(null);
                    setPlainCsvAcknowledged(false);
                    setReauthPassword("");
                    setPlainCsvDialogOpen(true);
                  }}
                >
                  <AlertTriangle className="h-4 w-4" />
                  {t("importExport.plainCsvAction")}
                </Button>
              </div>
            </Card>
          </TabsContent>
        </Tabs>

        <Dialog open={plainCsvDialogOpen} onOpenChange={setPlainCsvDialogOpen}>
          <DialogContent
            title={t("importExport.plainCsvWarningTitle")}
            description={t("importExport.plainCsvWarningDescription")}
          >
            <form onSubmit={(e) => void handlePlainCsvExport(e)} className="space-y-4">
              <div className="rounded-xl border border-[var(--vk-danger)]/30 bg-[var(--vk-danger-soft)] p-3 text-xs text-[var(--vk-danger)]">
                {t("importExport.plainCsvWarningDetail")}
              </div>

              <label className="flex items-start gap-2.5 text-xs text-[var(--vk-fg)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={plainCsvAcknowledged}
                  onChange={(e) => setPlainCsvAcknowledged(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[var(--vk-danger)]"
                />
                <span>{t("importExport.plainCsvAcknowledge")}</span>
              </label>

              <div>
                <Label htmlFor="ie-reauth-password">{t("auth.masterPassword")}</Label>
                <Input
                  id="ie-reauth-password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={reauthPassword}
                  onChange={(e) => setReauthPassword(e.target.value)}
                />
              </div>

              {plainCsvError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-[var(--vk-danger)]/30 bg-[var(--vk-danger-soft)] px-3.5 py-2.5 text-xs text-[var(--vk-danger)]"
                >
                  {plainCsvError}
                </div>
              ) : null}

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setPlainCsvDialogOpen(false)}
                >
                  {t("app.cancel")}
                </Button>
                <Button type="submit" variant="danger" loading={exportingPlain}>
                  {t("importExport.verifyAndDownloadCsv")}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
