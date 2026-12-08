import {
  MAX_ITEM_IMAGES,
  MAX_ITEM_IMAGE_DATA_URL_LENGTH,
  VaultItemImageSchema,
  type VaultItemImage,
} from "@vaultkey/core";
import { ChevronLeft, ChevronRight, ImagePlus, Star, Trash2, Upload, ZoomIn } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { Badge, Button, Card, Dialog, DialogContent, Input } from "../components/index.js";
import { cn } from "../components/cn.js";
import { useTranslation } from "../i18n/I18nProvider.js";

const ACCEPTED_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_DIMENSION = 1280;

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Failed to read image data."));
      }
    };
    reader.onerror = () => reject(new Error("Failed to read image file."));
    reader.readAsDataURL(file);
  });
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const timer = setTimeout(() => reject(new Error("Timed out decoding image.")), 4000);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error("Failed to decode image."));
    };
    img.src = src;
  });
}

/**
 * Compresses and resizes a user-selected screenshot client-side so it fits comfortably
 * inside the zero-knowledge encrypted item payload (never sent plaintext to any server).
 */
export async function compressImageFile(
  file: Blob,
): Promise<{ dataUrl: string; width?: number; height?: number }> {
  const mime = file.type.toLowerCase();
  if (mime && !ACCEPTED_MIME_TYPES.has(mime)) {
    throw new Error("Unsupported image type. Please upload PNG, JPEG, or WebP.");
  }

  const rawDataUrl = await readFileAsDataUrl(file);

  // Attempt Canvas resize/re-encode only when a real 2D Canvas context is available
  const probeCanvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
  let hasCanvas2d = false;
  if (probeCanvas) {
    try {
      hasCanvas2d = Boolean(probeCanvas.getContext("2d"));
    } catch {
      hasCanvas2d = false;
    }
  }

  if (hasCanvas2d) {
    try {
      const img = await loadHtmlImage(rawDataUrl);
      const origW = img.naturalWidth || img.width;
      const origH = img.naturalHeight || img.height;

      if (origW > 0 && origH > 0) {
        const attempts: Array<{ maxEdge: number; quality: number }> = [
          { maxEdge: MAX_DIMENSION, quality: 0.82 },
          { maxEdge: 960, quality: 0.72 },
          { maxEdge: 720, quality: 0.62 },
        ];

        for (const attempt of attempts) {
          const scale = Math.min(1, attempt.maxEdge / Math.max(origW, origH));
          const targetW = Math.max(1, Math.round(origW * scale));
          const targetH = Math.max(1, Math.round(origH * scale));
          const canvas = document.createElement("canvas");
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext("2d");
          if (!ctx) break;
          ctx.drawImage(img, 0, 0, targetW, targetH);

          // Prefer WebP; fall back to JPEG if WebView encoder doesn't emit image/webp
          let encoded = canvas.toDataURL("image/webp", attempt.quality);
          if (!encoded.startsWith("data:image/webp;base64,")) {
            encoded = canvas.toDataURL("image/jpeg", attempt.quality);
          }

          if (encoded.length <= MAX_ITEM_IMAGE_DATA_URL_LENGTH) {
            return { dataUrl: encoded, width: targetW, height: targetH };
          }
        }
      }
    } catch {
      // Fall through to validated raw data URL (e.g., jsdom test environment)
    }
  }

  // Validate raw data URL (works for small PNG/JPEG/WebP files or jsdom unit tests)
  VaultItemImageSchema.shape.dataUrl.parse(rawDataUrl);
  return { dataUrl: rawDataUrl };
}

export interface ItemImagesEditorProps {
  images: VaultItemImage[];
  onChange: (images: VaultItemImage[]) => void;
}

export function ItemImagesEditor({ images, onChange }: ItemImagesEditorProps) {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remainingSlots = Math.max(0, MAX_ITEM_IMAGES - images.length);

  const ingestFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) => f.size > 0);
    if (files.length === 0) return;

    if (remainingSlots <= 0) {
      setError(t("vault.images.maxReached", { max: MAX_ITEM_IMAGES }));
      return;
    }

    setBusy(true);
    setError(null);
    const added: VaultItemImage[] = [];

    try {
      for (const file of files.slice(0, remainingSlots)) {
        const compressed = await compressImageFile(file);
        const defaultCaption = file.name ? file.name.replace(/\.[^.]+$/, "").slice(0, 80) : "";
        added.push({
          id: globalThis.crypto.randomUUID(),
          dataUrl: compressed.dataUrl,
          caption: defaultCaption,
          width: compressed.width,
          height: compressed.height,
          addedAt: new Date().toISOString(),
        });
      }
      if (added.length > 0) {
        onChange([...images, ...added]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("vault.images.uploadError"));
    } finally {
      setBusy(false);
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedImages: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === "file" && ACCEPTED_MIME_TYPES.has(item.type)) {
        const file = item.getAsFile();
        if (file) pastedImages.push(file);
      }
    }
    if (pastedImages.length > 0) {
      e.preventDefault();
      void ingestFiles(pastedImages);
    }
  };

  const updateCaption = (id: string, caption: string) => {
    onChange(images.map((img) => (img.id === id ? { ...img, caption } : img)));
  };

  const promoteToCover = (id: string) => {
    const target = images.find((img) => img.id === id);
    if (!target) return;
    onChange([target, ...images.filter((img) => img.id !== id)]);
  };

  const removeImage = (id: string) => {
    onChange(images.filter((img) => img.id !== id));
  };

  return (
    <Card className="p-4 space-y-3" onPaste={handlePaste}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-xs font-semibold text-[var(--vk-fg-muted)]">
            {t("vault.images.title")}
          </span>
          <p className="mt-0.5 text-[11px] text-[var(--vk-fg-subtle)]">
            {t("vault.images.subtitle")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="muted" className="vk-tabular">
            {images.length} / {MAX_ITEM_IMAGES}
          </Badge>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy || remainingSlots === 0}
            onClick={() => fileInputRef.current?.click()}
          >
            <ImagePlus className="h-3.5 w-3.5" />
            {t("vault.images.uploadButton")}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple
            data-testid="item-image-input"
            className="hidden"
            onChange={(e) => {
              if (e.target.files) {
                void ingestFiles(e.target.files);
                e.target.value = "";
              }
            }}
          />
        </div>
      </div>

      {remainingSlots > 0 ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (e.dataTransfer.files) {
              void ingestFiles(e.dataTransfer.files);
            }
          }}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={cn(
            "flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 py-5 text-center transition-colors duration-150 cursor-pointer",
            dragging
              ? "border-[var(--vk-accent)] bg-[var(--vk-accent-soft)]"
              : "border-[var(--vk-border-strong)] bg-[var(--vk-bg-subtle)]/60 hover:border-[var(--vk-accent)]/60",
          )}
        >
          <Upload className="h-4 w-4 text-[var(--vk-fg-subtle)]" />
          <span className="text-xs font-medium text-[var(--vk-fg)]">
            {busy ? t("vault.images.processing") : t("vault.images.dropzoneHint")}
          </span>
          <span className="text-[11px] text-[var(--vk-fg-subtle)]">
            {t("vault.images.pasteHint")}
          </span>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--vk-danger)]/30 bg-[var(--vk-danger-soft)] px-3 py-2 text-xs text-[var(--vk-danger)]"
        >
          {error}
        </div>
      ) : null}

      {images.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {images.map((img, idx) => (
            <div
              key={img.id}
              data-testid={`editor-image-${idx}`}
              className="overflow-hidden rounded-xl border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)]"
            >
              <div className="relative aspect-[16/10] w-full overflow-hidden bg-black/10">
                <img
                  src={img.dataUrl}
                  alt={img.caption || t("vault.images.screenshotAlt", { index: idx + 1 })}
                  className="h-full w-full object-cover"
                />
                {idx === 0 ? (
                  <span className="absolute left-2 top-2 rounded-md bg-[var(--vk-accent)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--vk-accent-fg)] shadow-sm">
                    {t("vault.images.coverBadge")}
                  </span>
                ) : null}
                <div className="absolute right-1.5 top-1.5 flex items-center gap-1">
                  {idx > 0 ? (
                    <button
                      type="button"
                      onClick={() => promoteToCover(img.id)}
                      title={t("vault.images.setAsCover")}
                      aria-label={t("vault.images.setAsCover")}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-black/60 text-white backdrop-blur-xs transition-colors hover:bg-black/80 cursor-pointer"
                    >
                      <Star className="h-3 w-3" />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => removeImage(img.id)}
                    title={t("vault.images.remove")}
                    aria-label={t("vault.images.remove")}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-black/60 text-white backdrop-blur-xs transition-colors hover:bg-red-600 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
              <div className="p-2">
                <Input
                  value={img.caption}
                  maxLength={120}
                  placeholder={t("vault.images.captionPlaceholder")}
                  onChange={(e) => updateCaption(img.id, e.target.value)}
                  className="h-7 text-xs"
                />
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </Card>
  );
}

export interface ItemImagesGalleryProps {
  images: VaultItemImage[];
  itemName: string;
}

export function ItemImagesGallery({ images, itemName }: ItemImagesGalleryProps) {
  const { t } = useTranslation();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const isOpen = activeIndex !== null && activeIndex >= 0 && activeIndex < images.length;
  const activeImage = isOpen ? images[activeIndex] : null;

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") {
        setActiveIndex((prev) => (prev === null ? null : (prev + 1) % images.length));
      } else if (e.key === "ArrowLeft") {
        setActiveIndex((prev) =>
          prev === null ? null : (prev - 1 + images.length) % images.length,
        );
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, images.length]);

  if (images.length === 0) return null;

  return (
    <div className="border-b border-[var(--vk-border)] py-4" data-testid="item-images-gallery">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--vk-fg-subtle)]">
          {t("vault.images.galleryHeading", { count: images.length })}
        </span>
        <span className="text-[11px] text-[var(--vk-fg-subtle)]">
          {t("vault.images.clickToZoom")}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {images.map((img, idx) => (
          <button
            key={img.id}
            type="button"
            data-testid={`detail-image-${idx}`}
            onClick={() => setActiveIndex(idx)}
            className="group relative overflow-hidden rounded-xl border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)] text-left transition-[border-color,transform] duration-150 hover:border-[var(--vk-selected-border)] active:scale-[0.985] cursor-pointer"
          >
            <div className="relative aspect-[16/10] w-full overflow-hidden bg-black/10">
              <img
                src={img.dataUrl}
                alt={img.caption || `${itemName} screenshot ${idx + 1}`}
                className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
              />
              <span className="pointer-events-none absolute right-2 top-2 inline-flex h-6 w-6 items-center justify-center rounded-md bg-black/55 text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                <ZoomIn className="h-3.5 w-3.5" />
              </span>
            </div>
            {img.caption ? (
              <div className="truncate px-2.5 py-1.5 text-[11px] font-medium text-[var(--vk-fg-muted)]">
                {img.caption}
              </div>
            ) : null}
          </button>
        ))}
      </div>

      <Dialog
        open={isOpen}
        onOpenChange={(open) => {
          if (!open) setActiveIndex(null);
        }}
      >
        <DialogContent
          title={
            activeImage?.caption || `${itemName} (${(activeIndex ?? 0) + 1} / ${images.length})`
          }
          description={t("vault.images.lightboxHint")}
          className="max-w-3xl"
        >
          {activeImage ? (
            <div className="space-y-3">
              <div className="relative flex max-h-[65vh] items-center justify-center overflow-hidden rounded-lg border border-[var(--vk-border)] bg-black/90">
                <img
                  src={activeImage.dataUrl}
                  alt={activeImage.caption || itemName}
                  className="max-h-[65vh] w-auto object-contain"
                />
              </div>

              {images.length > 1 ? (
                <div className="flex items-center justify-between">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      setActiveIndex((prev) =>
                        prev === null ? null : (prev - 1 + images.length) % images.length,
                      )
                    }
                  >
                    <ChevronLeft className="h-4 w-4" />
                    {t("app.back")}
                  </Button>
                  <span className="vk-tabular text-xs text-[var(--vk-fg-muted)]">
                    {(activeIndex ?? 0) + 1} / {images.length}
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      setActiveIndex((prev) => (prev === null ? null : (prev + 1) % images.length))
                    }
                  >
                    {t("app.continue")}
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
