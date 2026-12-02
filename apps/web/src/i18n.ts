import { useMemo } from "react";

import { i18nResources } from "./i18nResources.ts";

const SYSTEM_FORMAT_LOCALE = new Intl.DateTimeFormat().resolvedOptions().locale;

/** Dates and numbers follow the system locale rather than a product-specific locale. */
export function getFormatLocale(): string {
  return SYSTEM_FORMAT_LOCALE;
}

function interpolate(message: string, values?: Record<string, unknown>): string {
  if (!values) return message;
  return message.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_match, key: string) => {
    const value = values[key];
    return value === undefined || value === null ? "" : String(value);
  });
}

/**
 * Minimal English translator for the design-canvas editor. Message keys are
 * `namespace:key`; unknown keys are returned as-is so missing copy stays visible.
 */
export function t(message: string, values?: Record<string, unknown>): string {
  const separator = message.indexOf(":");
  if (separator <= 0) return interpolate(message, values);
  const namespace = message.slice(0, separator);
  const key = message.slice(separator + 1);
  const catalog = i18nResources[namespace];
  const template = catalog?.[key];
  return interpolate(template ?? message, values);
}

export function useTranslation(): {
  t: typeof t;
  locale: string;
  formatLocale: string;
} {
  return useMemo(() => ({ t, locale: "en", formatLocale: getFormatLocale() }), []);
}
