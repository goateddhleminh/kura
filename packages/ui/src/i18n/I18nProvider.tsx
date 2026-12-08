import React, { createContext, useCallback, useContext, useMemo, useState } from "react";
import enDict from "./en.json";
import viDict from "./vi.json";

export type Locale = "en" | "vi";

type NestedDict = { [key: string]: string | NestedDict };

const DICTIONARIES: Record<Locale, NestedDict> = {
  en: enDict as NestedDict,
  vi: viDict as NestedDict,
};

function lookupKey(dict: NestedDict, path: string): string | undefined {
  const parts = path.split(".");
  let current: string | NestedDict | undefined = dict;
  for (const part of parts) {
    if (current === undefined || typeof current === "string") {
      return undefined;
    }
    current = current[part];
  }
  return typeof current === "string" ? current : undefined;
}

export function translate(
  locale: Locale,
  key: string,
  params?: Record<string, string | number>,
): string {
  const raw = lookupKey(DICTIONARIES[locale], key) ?? lookupKey(DICTIONARIES.en, key) ?? key;
  if (!params) {
    return raw;
  }
  return raw.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const val = params[name];
    return val !== undefined ? String(val) : `{${name}}`;
  });
}

export interface I18nContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export interface I18nProviderProps {
  children: React.ReactNode;
  defaultLocale?: Locale;
  locale?: Locale;
  onLocaleChange?: (locale: Locale) => void;
}

export function I18nProvider({
  children,
  defaultLocale = "en",
  locale: controlledLocale,
  onLocaleChange,
}: I18nProviderProps) {
  const [internalLocale, setInternalLocale] = useState<Locale>(defaultLocale);
  const locale = controlledLocale ?? internalLocale;

  const setLocale = useCallback(
    (next: Locale) => {
      if (controlledLocale === undefined) {
        setInternalLocale(next);
      }
      onLocaleChange?.(next);
    },
    [controlledLocale, onLocaleChange],
  );

  const t = useCallback(
    (key: string, params?: Record<string, string | number>) => translate(locale, key, params),
    [locale],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale,
      t,
    }),
    [locale, setLocale, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useTranslation(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useTranslation must be used within an I18nProvider");
  }
  return ctx;
}
