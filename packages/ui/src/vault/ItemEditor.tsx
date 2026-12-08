import {
  VaultItemSchema,
  type CustomField,
  type CustomFieldType,
  type ItemType,
  type PasswordGeneratorOptions,
  type VaultItem,
  type WifiSecurityType,
} from "@vaultkey/core";
import { Plus, Sparkles, Star, Trash2 } from "lucide-react";
import React, { useState } from "react";
import {
  Button,
  Card,
  Dialog,
  DialogContent,
  Input,
  Label,
  Select,
  Textarea,
} from "../components/index.js";
import { PasswordGeneratorPanel } from "../generator/PasswordGeneratorPanel.js";
import { useTranslation } from "../i18n/I18nProvider.js";
import { ItemImagesEditor } from "./ItemImagesSection.js";
import type { DecryptedFolderEntry, DecryptedTagEntry } from "./types.js";

const ITEM_TYPES: ItemType[] = ["login", "card", "note", "identity", "wifi", "license"];

export interface ItemEditorProps {
  vaultId: string;
  initialItem?: VaultItem;
  initialType?: ItemType;
  folders: DecryptedFolderEntry[];
  tags: DecryptedTagEntry[];
  defaultGeneratorOptions?: PasswordGeneratorOptions;
  onSave: (item: VaultItem, isNew: boolean) => Promise<void>;
  onCancel: () => void;
}

function createEmptyItem(vaultId: string, type: ItemType): VaultItem {
  const nowIso = new Date().toISOString();
  const base = {
    id: globalThis.crypto.randomUUID(),
    vaultId,
    folderId: null,
    tagIds: [] as string[],
    name: "",
    favorite: false,
    note: "",
    customFields: [] as CustomField[],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  switch (type) {
    case "login":
      return { ...base, type: "login", username: "", password: "", urls: [""] };
    case "card":
      return {
        ...base,
        type: "card",
        cardholderName: "",
        cardNumber: "",
        cvc: "",
        pin: "",
        expiryMonth: "",
        expiryYear: "",
        zipCode: "",
      };
    case "note":
      return { ...base, type: "note", content: "" };
    case "identity":
      return {
        ...base,
        type: "identity",
        fullName: "",
        email: "",
        phoneNumber: "",
        address1: "",
        address2: "",
        city: "",
        state: "",
        zipCode: "",
        country: "",
      };
    case "wifi":
      return {
        ...base,
        type: "wifi",
        ssid: "",
        password: "",
        securityType: "WPA2",
      };
    case "license":
      return {
        ...base,
        type: "license",
        softwareName: "",
        licenseKey: "",
        licensedTo: "",
        email: "",
        version: "",
        expiresAt: "",
      };
  }
}

export function ItemEditor({
  vaultId,
  initialItem,
  initialType = "login",
  folders,
  tags,
  defaultGeneratorOptions,
  onSave,
  onCancel,
}: ItemEditorProps) {
  const { t } = useTranslation();
  const isNew = !initialItem;

  const [draft, setDraft] = useState<VaultItem>(
    () => initialItem ?? createEmptyItem(vaultId, initialType),
  );
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeFolders = folders.filter((f) => !f.deletedAt);
  const activeTags = tags.filter((tg) => !tg.deletedAt);

  const handleTypeChange = (nextType: ItemType) => {
    if (!isNew) return;
    const empty = createEmptyItem(vaultId, nextType);
    setDraft({
      ...empty,
      id: draft.id,
      name: draft.name,
      folderId: draft.folderId,
      tagIds: draft.tagIds,
      favorite: draft.favorite,
      note: draft.note,
      customFields: draft.customFields,
      images: draft.images,
    });
  };

  const toggleTag = (tagId: string) => {
    const exists = draft.tagIds.includes(tagId);
    setDraft({
      ...draft,
      tagIds: exists ? draft.tagIds.filter((id) => id !== tagId) : [...draft.tagIds, tagId],
    });
  };

  const addCustomField = () => {
    setDraft({
      ...draft,
      customFields: [
        ...draft.customFields,
        {
          id: globalThis.crypto.randomUUID(),
          label: "",
          value: "",
          type: "text",
        },
      ],
    });
  };

  const updateCustomField = (id: string, patch: Partial<CustomField>) => {
    setDraft({
      ...draft,
      customFields: draft.customFields.map((cf) => (cf.id === id ? { ...cf, ...patch } : cf)),
    });
  };

  const removeCustomField = (id: string) => {
    setDraft({
      ...draft,
      customFields: draft.customFields.filter((cf) => cf.id !== id),
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const nowIso = new Date().toISOString();

    let prepared: VaultItem = {
      ...draft,
      name: draft.name.trim() || t(`vault.itemTypes.${draft.type}`),
      updatedAt: nowIso,
    };

    if (prepared.type === "login") {
      const cleanedUrls = prepared.urls.map((u) => u.trim()).filter(Boolean);
      const passwordChanged =
        !initialItem ||
        (initialItem.type === "login" && initialItem.password !== prepared.password);
      prepared = {
        ...prepared,
        urls: cleanedUrls,
        ...(prepared.totp?.trim() ? { totp: prepared.totp.trim() } : { totp: undefined }),
        ...(passwordChanged && prepared.password ? { passwordUpdatedAt: nowIso } : {}),
      };
    }

    const parsed = VaultItemSchema.safeParse(prepared);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Validation error");
      return;
    }

    setSaving(true);
    try {
      await onSave(parsed.data, isNew);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("app.error"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto p-5 sm:p-6">
      <form onSubmit={(e) => void handleSubmit(e)} className="mx-auto max-w-2xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold tracking-tight">
            {isNew ? t("vault.newItem") : t("app.edit")}
          </h2>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("vault.favoriteToggle")}
              onClick={() => setDraft({ ...draft, favorite: !draft.favorite })}
            >
              <Star
                className={draft.favorite ? "h-4 w-4 fill-amber-400 text-amber-400" : "h-4 w-4"}
              />
            </Button>
            <Button type="button" variant="secondary" onClick={onCancel}>
              {t("app.cancel")}
            </Button>
            <Button type="submit" loading={saving}>
              {t("app.save")}
            </Button>
          </div>
        </div>

        <Card className="p-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="item-name">{t("vault.fields.name")}</Label>
              <Input
                id="item-name"
                autoFocus
                required
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </div>

            <div>
              <Label htmlFor="item-type">{t("vault.types")}</Label>
              <Select
                id="item-type"
                disabled={!isNew}
                value={draft.type}
                onChange={(e) => handleTypeChange(e.target.value as ItemType)}
              >
                {ITEM_TYPES.map((itemType) => (
                  <option key={itemType} value={itemType}>
                    {t(`vault.itemTypes.${itemType}`)}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="item-folder">{t("vault.fields.folder")}</Label>
              <Select
                id="item-folder"
                value={draft.folderId ?? ""}
                onChange={(e) => setDraft({ ...draft, folderId: e.target.value || null })}
              >
                <option value="">{t("vault.unfiled")}</option>
                {activeFolders.map((f) => (
                  <option key={f.folder.id} value={f.folder.id}>
                    {f.folder.name}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <Label>{t("vault.fields.tags")}</Label>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {activeTags.map((tg) => {
                  const selected = draft.tagIds.includes(tg.tag.id);
                  return (
                    <button
                      key={tg.tag.id}
                      type="button"
                      onClick={() => toggleTag(tg.tag.id)}
                      className={
                        selected
                          ? "rounded-full border border-[var(--vk-accent)] bg-[var(--vk-accent-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--vk-accent)] cursor-pointer"
                          : "rounded-full border border-[var(--vk-border)] px-2.5 py-0.5 text-xs text-[var(--vk-fg-muted)] hover:border-[var(--vk-border-strong)] cursor-pointer"
                      }
                    >
                      {tg.tag.name}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </Card>

        <Card className="p-4 space-y-4">
          {draft.type === "login" ? (
            <>
              <div>
                <Label htmlFor="login-username">{t("vault.fields.username")}</Label>
                <Input
                  id="login-username"
                  value={draft.username}
                  onChange={(e) => setDraft({ ...draft, username: e.target.value })}
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <Label htmlFor="login-password" className="mb-0">
                    {t("vault.fields.password")}
                  </Label>
                  <button
                    type="button"
                    onClick={() => setGeneratorOpen(true)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--vk-accent)] hover:underline cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {t("generator.title")}
                  </button>
                </div>
                <Input
                  id="login-password"
                  type="password"
                  value={draft.password}
                  onChange={(e) => setDraft({ ...draft, password: e.target.value })}
                />
              </div>

              <div>
                <Label htmlFor="login-totp">{t("vault.fields.totp")}</Label>
                <Input
                  id="login-totp"
                  value={draft.totp ?? ""}
                  onChange={(e) => setDraft({ ...draft, totp: e.target.value })}
                  placeholder="otpauth://totp/... or Base32 secret"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="mb-0">{t("vault.fields.urls")}</Label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setDraft({ ...draft, urls: [...draft.urls, ""] })}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {t("vault.fields.addUrl")}
                  </Button>
                </div>
                {draft.urls.map((url, idx) => (
                  <div key={idx} className="flex gap-2">
                    <Input
                      value={url}
                      placeholder="https://example.com"
                      onChange={(e) => {
                        const nextUrls = [...draft.urls];
                        nextUrls[idx] = e.target.value;
                        setDraft({ ...draft, urls: nextUrls });
                      }}
                    />
                    {draft.urls.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            urls: draft.urls.filter((_, i) => i !== idx),
                          })
                        }
                      >
                        <Trash2 className="h-4 w-4 text-[var(--vk-danger)]" />
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            </>
          ) : null}

          {draft.type === "card" ? (
            <>
              <div>
                <Label htmlFor="card-holder">{t("vault.fields.cardholderName")}</Label>
                <Input
                  id="card-holder"
                  value={draft.cardholderName}
                  onChange={(e) => setDraft({ ...draft, cardholderName: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="card-number">{t("vault.fields.cardNumber")}</Label>
                <Input
                  id="card-number"
                  value={draft.cardNumber}
                  onChange={(e) => setDraft({ ...draft, cardNumber: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <Label htmlFor="card-month">{t("vault.fields.expiryMonth")}</Label>
                  <Input
                    id="card-month"
                    placeholder="12"
                    value={draft.expiryMonth}
                    onChange={(e) => setDraft({ ...draft, expiryMonth: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="card-year">{t("vault.fields.expiryYear")}</Label>
                  <Input
                    id="card-year"
                    placeholder="2029"
                    value={draft.expiryYear}
                    onChange={(e) => setDraft({ ...draft, expiryYear: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="card-cvc">{t("vault.fields.cvc")}</Label>
                  <Input
                    id="card-cvc"
                    type="password"
                    value={draft.cvc}
                    onChange={(e) => setDraft({ ...draft, cvc: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="card-pin">{t("vault.fields.pin")}</Label>
                  <Input
                    id="card-pin"
                    type="password"
                    value={draft.pin}
                    onChange={(e) => setDraft({ ...draft, pin: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <Label htmlFor="card-zip">{t("vault.fields.zipCode")}</Label>
                <Input
                  id="card-zip"
                  value={draft.zipCode}
                  onChange={(e) => setDraft({ ...draft, zipCode: e.target.value })}
                />
              </div>
            </>
          ) : null}

          {draft.type === "note" ? (
            <div>
              <Label htmlFor="note-content">{t("vault.fields.content")}</Label>
              <Textarea
                id="note-content"
                rows={6}
                value={draft.content}
                onChange={(e) => setDraft({ ...draft, content: e.target.value })}
              />
            </div>
          ) : null}

          {draft.type === "identity" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="id-fullname">{t("vault.fields.fullName")}</Label>
                <Input
                  id="id-fullname"
                  value={draft.fullName}
                  onChange={(e) => setDraft({ ...draft, fullName: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="id-email">{t("vault.fields.email")}</Label>
                <Input
                  id="id-email"
                  value={draft.email}
                  onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="id-phone">{t("vault.fields.phoneNumber")}</Label>
                <Input
                  id="id-phone"
                  value={draft.phoneNumber}
                  onChange={(e) => setDraft({ ...draft, phoneNumber: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="id-addr1">{t("vault.fields.address1")}</Label>
                <Input
                  id="id-addr1"
                  value={draft.address1}
                  onChange={(e) => setDraft({ ...draft, address1: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="id-addr2">{t("vault.fields.address2")}</Label>
                <Input
                  id="id-addr2"
                  value={draft.address2}
                  onChange={(e) => setDraft({ ...draft, address2: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="id-city">{t("vault.fields.city")}</Label>
                <Input
                  id="id-city"
                  value={draft.city}
                  onChange={(e) => setDraft({ ...draft, city: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="id-state">{t("vault.fields.state")}</Label>
                <Input
                  id="id-state"
                  value={draft.state}
                  onChange={(e) => setDraft({ ...draft, state: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="id-zip">{t("vault.fields.zipCode")}</Label>
                <Input
                  id="id-zip"
                  value={draft.zipCode}
                  onChange={(e) => setDraft({ ...draft, zipCode: e.target.value })}
                />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="id-country">{t("vault.fields.country")}</Label>
                <Input
                  id="id-country"
                  value={draft.country}
                  onChange={(e) => setDraft({ ...draft, country: e.target.value })}
                />
              </div>
            </div>
          ) : null}

          {draft.type === "wifi" ? (
            <>
              <div>
                <Label htmlFor="wifi-ssid">{t("vault.fields.ssid")}</Label>
                <Input
                  id="wifi-ssid"
                  value={draft.ssid}
                  onChange={(e) => setDraft({ ...draft, ssid: e.target.value })}
                />
              </div>
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <Label htmlFor="wifi-password" className="mb-0">
                    {t("vault.fields.password")}
                  </Label>
                  <button
                    type="button"
                    onClick={() => setGeneratorOpen(true)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--vk-accent)] hover:underline cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {t("generator.title")}
                  </button>
                </div>
                <Input
                  id="wifi-password"
                  type="password"
                  value={draft.password}
                  onChange={(e) => setDraft({ ...draft, password: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="wifi-sec">{t("vault.fields.securityType")}</Label>
                <Select
                  id="wifi-sec"
                  value={draft.securityType}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      securityType: e.target.value as WifiSecurityType,
                    })
                  }
                >
                  <option value="WPA3">WPA3</option>
                  <option value="WPA2">WPA2</option>
                  <option value="WPA">WPA</option>
                  <option value="WEP">WEP</option>
                  <option value="OPEN">OPEN</option>
                </Select>
              </div>
            </>
          ) : null}

          {draft.type === "license" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="lic-soft">{t("vault.fields.softwareName")}</Label>
                <Input
                  id="lic-soft"
                  value={draft.softwareName}
                  onChange={(e) => setDraft({ ...draft, softwareName: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="lic-key">{t("vault.fields.licenseKey")}</Label>
                <Input
                  id="lic-key"
                  value={draft.licenseKey}
                  onChange={(e) => setDraft({ ...draft, licenseKey: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="lic-to">{t("vault.fields.licensedTo")}</Label>
                <Input
                  id="lic-to"
                  value={draft.licensedTo}
                  onChange={(e) => setDraft({ ...draft, licensedTo: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="lic-email">{t("vault.fields.email")}</Label>
                <Input
                  id="lic-email"
                  value={draft.email}
                  onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="lic-ver">{t("vault.fields.version")}</Label>
                <Input
                  id="lic-ver"
                  value={draft.version}
                  onChange={(e) => setDraft({ ...draft, version: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="lic-exp">{t("vault.fields.expiresAt")}</Label>
                <Input
                  id="lic-exp"
                  value={draft.expiresAt}
                  onChange={(e) => setDraft({ ...draft, expiresAt: e.target.value })}
                />
              </div>
            </div>
          ) : null}
        </Card>

        <ItemImagesEditor
          images={draft.images ?? []}
          onChange={(nextImages) =>
            setDraft({ ...draft, images: nextImages.length > 0 ? nextImages : undefined })
          }
        />

        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--vk-fg-muted)]">
              {t("vault.customFields")}
            </span>
            <Button type="button" variant="ghost" size="sm" onClick={addCustomField}>
              <Plus className="h-3.5 w-3.5" />
              {t("vault.addCustomField")}
            </Button>
          </div>

          {draft.customFields.map((cf) => (
            <div key={cf.id} className="grid grid-cols-1 gap-2 sm:grid-cols-12 items-center">
              <Input
                placeholder={t("vault.fieldLabel")}
                value={cf.label}
                onChange={(e) => updateCustomField(cf.id, { label: e.target.value })}
                className="sm:col-span-4"
              />
              <Input
                placeholder={t("vault.fieldValue")}
                type={cf.type === "hidden" ? "password" : "text"}
                value={cf.value}
                onChange={(e) => updateCustomField(cf.id, { value: e.target.value })}
                className="sm:col-span-5"
              />
              <Select
                value={cf.type}
                onChange={(e) =>
                  updateCustomField(cf.id, { type: e.target.value as CustomFieldType })
                }
                className="sm:col-span-2"
              >
                <option value="text">{t("vault.fieldTypeText")}</option>
                <option value="hidden">{t("vault.fieldTypeHidden")}</option>
                <option value="url">{t("vault.fieldTypeUrl")}</option>
                <option value="date">{t("vault.fieldTypeDate")}</option>
              </Select>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => removeCustomField(cf.id)}
                className="sm:col-span-1"
              >
                <Trash2 className="h-4 w-4 text-[var(--vk-danger)]" />
              </Button>
            </div>
          ))}

          <div>
            <Label htmlFor="item-note">{t("vault.notes")}</Label>
            <Textarea
              id="item-note"
              rows={3}
              value={draft.note}
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
            />
          </div>
        </Card>

        {error ? (
          <div className="rounded-xl border border-[var(--vk-danger)]/30 bg-[var(--vk-danger-soft)] px-3.5 py-2.5 text-xs text-[var(--vk-danger)]">
            {error}
          </div>
        ) : null}
      </form>

      <Dialog open={generatorOpen} onOpenChange={setGeneratorOpen}>
        <DialogContent title={t("generator.title")}>
          <PasswordGeneratorPanel
            defaultOptions={defaultGeneratorOptions}
            onUsePassword={(pw) => {
              if (draft.type === "login" || draft.type === "wifi") {
                setDraft({ ...draft, password: pw });
              }
              setGeneratorOpen(false);
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
