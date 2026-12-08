import { generatePassword, type PasswordGeneratorOptions } from "@vaultkey/core";
import { motion } from "framer-motion";
import { Check, Copy, RefreshCw } from "lucide-react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { StrengthMeter } from "../auth/StrengthMeter.js";
import {
  Button,
  EASE_OUT_EXPO,
  Input,
  Label,
  SPRING_TACTILE,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
} from "../components/index.js";
import { useTranslation } from "../i18n/I18nProvider.js";

export type GeneratorMode = "random" | "passphrase" | "pronounceable";

export interface PasswordGeneratorPanelProps {
  defaultOptions?: PasswordGeneratorOptions;
  onOptionsChange?: (options: PasswordGeneratorOptions) => void;
  onCopyPassword?: (password: string) => Promise<void> | void;
  onUsePassword?: (password: string) => void;
}

export function PasswordGeneratorPanel({
  defaultOptions,
  onOptionsChange,
  onCopyPassword,
  onUsePassword,
}: PasswordGeneratorPanelProps) {
  const { t } = useTranslation();

  const initialMode: GeneratorMode =
    defaultOptions?.mode === "passphrase"
      ? "passphrase"
      : defaultOptions?.mode === "pronounceable"
        ? "pronounceable"
        : "random";

  const [mode, setMode] = useState<GeneratorMode>(initialMode);

  // Random options
  const [length, setLength] = useState<number>(
    defaultOptions && (!defaultOptions.mode || defaultOptions.mode === "random")
      ? (defaultOptions.length ?? 20)
      : 20,
  );
  const [uppercase, setUppercase] = useState<boolean>(
    defaultOptions && (!defaultOptions.mode || defaultOptions.mode === "random")
      ? (defaultOptions.uppercase ?? true)
      : true,
  );
  const [lowercase, setLowercase] = useState<boolean>(
    defaultOptions && (!defaultOptions.mode || defaultOptions.mode === "random")
      ? (defaultOptions.lowercase ?? true)
      : true,
  );
  const [digits, setDigits] = useState<boolean>(
    defaultOptions && (!defaultOptions.mode || defaultOptions.mode === "random")
      ? (defaultOptions.digits ?? true)
      : true,
  );
  const [symbols, setSymbols] = useState<boolean>(
    defaultOptions && (!defaultOptions.mode || defaultOptions.mode === "random")
      ? (defaultOptions.symbols ?? true)
      : true,
  );
  const [excludeAmbiguous, setExcludeAmbiguous] = useState<boolean>(
    defaultOptions && (!defaultOptions.mode || defaultOptions.mode === "random")
      ? (defaultOptions.excludeAmbiguous ?? false)
      : false,
  );

  // Passphrase options
  const [wordCount, setWordCount] = useState<number>(
    defaultOptions?.mode === "passphrase" ? (defaultOptions.wordCount ?? 5) : 5,
  );
  const [separator, setSeparator] = useState<string>(
    defaultOptions?.mode === "passphrase" ? (defaultOptions.separator ?? "-") : "-",
  );
  const [phraseCapitalize, setPhraseCapitalize] = useState<boolean>(
    defaultOptions?.mode === "passphrase" ? (defaultOptions.capitalize ?? true) : true,
  );
  const [phraseIncludeNumber, setPhraseIncludeNumber] = useState<boolean>(
    defaultOptions?.mode === "passphrase" ? (defaultOptions.includeNumber ?? true) : true,
  );

  // Pronounceable options
  const [pronounceLength, setPronounceLength] = useState<number>(
    defaultOptions?.mode === "pronounceable" ? (defaultOptions.length ?? 16) : 16,
  );
  const [pronounceCapitalize, setPronounceCapitalize] = useState<boolean>(
    defaultOptions?.mode === "pronounceable" ? (defaultOptions.capitalize ?? true) : true,
  );
  const [pronounceIncludeNumber, setPronounceIncludeNumber] = useState<boolean>(
    defaultOptions?.mode === "pronounceable" ? (defaultOptions.includeNumber ?? true) : true,
  );

  const buildOptions = useCallback((): PasswordGeneratorOptions => {
    if (mode === "passphrase") {
      return {
        mode: "passphrase",
        wordCount,
        separator,
        capitalize: phraseCapitalize,
        includeNumber: phraseIncludeNumber,
      };
    }
    if (mode === "pronounceable") {
      return {
        mode: "pronounceable",
        length: pronounceLength,
        capitalize: pronounceCapitalize,
        includeNumber: pronounceIncludeNumber,
      };
    }
    return {
      mode: "random",
      length,
      uppercase,
      lowercase,
      digits,
      symbols,
      excludeAmbiguous,
    };
  }, [
    mode,
    wordCount,
    separator,
    phraseCapitalize,
    phraseIncludeNumber,
    pronounceLength,
    pronounceCapitalize,
    pronounceIncludeNumber,
    length,
    uppercase,
    lowercase,
    digits,
    symbols,
    excludeAmbiguous,
  ]);

  const [generated, setGenerated] = useState<string>(() => generatePassword(buildOptions()));
  const [spinCount, setSpinCount] = useState(0);
  const [copied, setCopied] = useState(false);

  const onOptionsChangeRef = useRef(onOptionsChange);
  const lastSavedOptionsRef = useRef<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    onOptionsChangeRef.current = onOptionsChange;
  }, [onOptionsChange]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Persist changed generator options without auto-regenerating or causing callback loops
  useEffect(() => {
    const opts = buildOptions();
    const serialized = JSON.stringify(opts);
    if (lastSavedOptionsRef.current === null) {
      lastSavedOptionsRef.current = serialized;
      return;
    }
    if (serialized !== lastSavedOptionsRef.current) {
      lastSavedOptionsRef.current = serialized;
      onOptionsChangeRef.current?.(opts);
    }
  }, [buildOptions]);

  const regenerate = useCallback(() => {
    const opts = buildOptions();
    setGenerated(generatePassword(opts));
    setSpinCount((c) => c + 1);
  }, [buildOptions]);

  const handleCopy = async () => {
    try {
      if (onCopyPassword) {
        await onCopyPassword(generated);
      } else if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(generated);
      }
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard write failed; leave Copy state unchanged
    }
  };

  const ensureAtLeastOneClass = (next: {
    uppercase: boolean;
    lowercase: boolean;
    digits: boolean;
    symbols: boolean;
  }) => {
    if (!next.uppercase && !next.lowercase && !next.digits && !next.symbols) {
      return;
    }
    setUppercase(next.uppercase);
    setLowercase(next.lowercase);
    setDigits(next.digits);
    setSymbols(next.symbols);
  };

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)] p-4 sm:p-5">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
          <motion.code
            key={spinCount}
            initial={spinCount > 0 ? { opacity: 0.45, filter: "blur(3px)" } : false}
            animate={{ opacity: 1, filter: "blur(0px)" }}
            transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
            data-testid="generated-password"
            className="vk-mono block flex-1 break-all text-lg font-medium leading-relaxed tracking-wide text-[var(--vk-fg)] sm:text-[19px]"
          >
            {Array.from(generated).map((ch, idx) =>
              ch >= "0" && ch <= "9" ? (
                <span key={idx} className="text-[var(--vk-pw-digit)]">
                  {ch}
                </span>
              ) : /[^a-zA-Z0-9\s]/.test(ch) ? (
                <span key={idx} className="text-[var(--vk-pw-symbol)]">
                  {ch}
                </span>
              ) : (
                <React.Fragment key={idx}>{ch}</React.Fragment>
              ),
            )}
          </motion.code>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={regenerate}
              title={t("generator.regenerate")}
              aria-label={t("generator.regenerate")}
            >
              <motion.span
                animate={{ rotate: spinCount * 180 }}
                transition={SPRING_TACTILE}
                className="inline-flex"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </motion.span>
              <span className="hidden sm:inline">{t("generator.regenerate")}</span>
            </Button>
            <Button type="button" variant="primary" size="sm" onClick={() => void handleCopy()}>
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? t("app.copied") : t("app.copy")}
            </Button>
          </div>
        </div>
        <StrengthMeter password={generated} />
      </div>

      <Tabs value={mode} onValueChange={(v) => setMode(v as GeneratorMode)}>
        <TabsList className="w-full">
          <TabsTrigger value="random" className="flex-1">
            {t("generator.modeRandom")}
          </TabsTrigger>
          <TabsTrigger value="passphrase" className="flex-1">
            {t("generator.modePassphrase")}
          </TabsTrigger>
          <TabsTrigger value="pronounceable" className="flex-1">
            {t("generator.modePronounceable")}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {mode === "random" ? (
        <div className="space-y-3">
          <div>
            <div className="mb-1 flex items-center justify-between text-xs">
              <Label className="mb-0">{t("generator.length", { length })}</Label>
            </div>
            <input
              type="range"
              min={8}
              max={128}
              value={length}
              onChange={(e) => setLength(Number(e.target.value))}
              className="w-full accent-[var(--vk-accent)]"
            />
          </div>
          <div className="divide-y divide-[var(--vk-border)] border-t border-[var(--vk-border)]">
            <label className="flex items-center justify-between py-2.5 text-[13px] text-[var(--vk-fg)] cursor-pointer">
              <span>{t("generator.uppercase")}</span>
              <Switch
                checked={uppercase}
                onCheckedChange={(checked) =>
                  ensureAtLeastOneClass({ uppercase: checked, lowercase, digits, symbols })
                }
              />
            </label>
            <label className="flex items-center justify-between py-2.5 text-[13px] text-[var(--vk-fg)] cursor-pointer">
              <span>{t("generator.lowercase")}</span>
              <Switch
                checked={lowercase}
                onCheckedChange={(checked) =>
                  ensureAtLeastOneClass({ uppercase, lowercase: checked, digits, symbols })
                }
              />
            </label>
            <label className="flex items-center justify-between py-2.5 text-[13px] text-[var(--vk-fg)] cursor-pointer">
              <span>{t("generator.digits")}</span>
              <Switch
                checked={digits}
                onCheckedChange={(checked) =>
                  ensureAtLeastOneClass({ uppercase, lowercase, digits: checked, symbols })
                }
              />
            </label>
            <label className="flex items-center justify-between py-2.5 text-[13px] text-[var(--vk-fg)] cursor-pointer">
              <span>{t("generator.symbols")}</span>
              <Switch
                checked={symbols}
                onCheckedChange={(checked) =>
                  ensureAtLeastOneClass({ uppercase, lowercase, digits, symbols: checked })
                }
              />
            </label>
            <label className="flex items-center justify-between py-2.5 text-[13px] text-[var(--vk-fg)] cursor-pointer">
              <span>{t("generator.excludeAmbiguous")}</span>
              <Switch checked={excludeAmbiguous} onCheckedChange={setExcludeAmbiguous} />
            </label>
          </div>
        </div>
      ) : null}

      {mode === "passphrase" ? (
        <div className="space-y-3">
          <div>
            <Label>{t("generator.wordCount", { count: wordCount })}</Label>
            <input
              type="range"
              min={3}
              max={12}
              value={wordCount}
              onChange={(e) => setWordCount(Number(e.target.value))}
              className="w-full accent-[var(--vk-accent)]"
            />
          </div>
          <div>
            <Label htmlFor="gen-separator">{t("generator.separator")}</Label>
            <Input
              id="gen-separator"
              value={separator}
              maxLength={4}
              onChange={(e) => setSeparator(e.target.value)}
            />
          </div>
          <div className="divide-y divide-[var(--vk-border)] border-t border-[var(--vk-border)]">
            <label className="flex items-center justify-between py-2.5 text-[13px] text-[var(--vk-fg)] cursor-pointer">
              <span>{t("generator.capitalize")}</span>
              <Switch checked={phraseCapitalize} onCheckedChange={setPhraseCapitalize} />
            </label>
            <label className="flex items-center justify-between py-2.5 text-[13px] text-[var(--vk-fg)] cursor-pointer">
              <span>{t("generator.includeNumber")}</span>
              <Switch checked={phraseIncludeNumber} onCheckedChange={setPhraseIncludeNumber} />
            </label>
          </div>
        </div>
      ) : null}

      {mode === "pronounceable" ? (
        <div className="space-y-3">
          <div>
            <Label>{t("generator.length", { length: pronounceLength })}</Label>
            <input
              type="range"
              min={8}
              max={64}
              value={pronounceLength}
              onChange={(e) => setPronounceLength(Number(e.target.value))}
              className="w-full accent-[var(--vk-accent)]"
            />
          </div>
          <div className="divide-y divide-[var(--vk-border)] border-t border-[var(--vk-border)]">
            <label className="flex items-center justify-between py-2.5 text-[13px] text-[var(--vk-fg)] cursor-pointer">
              <span>{t("generator.capitalize")}</span>
              <Switch checked={pronounceCapitalize} onCheckedChange={setPronounceCapitalize} />
            </label>
            <label className="flex items-center justify-between py-2.5 text-[13px] text-[var(--vk-fg)] cursor-pointer">
              <span>{t("generator.includeNumber")}</span>
              <Switch
                checked={pronounceIncludeNumber}
                onCheckedChange={setPronounceIncludeNumber}
              />
            </label>
          </div>
        </div>
      ) : null}

      {onUsePassword ? (
        <Button type="button" className="w-full" onClick={() => onUsePassword(generated)}>
          {t("generator.usePassword")}
        </Button>
      ) : null}
    </div>
  );
}
