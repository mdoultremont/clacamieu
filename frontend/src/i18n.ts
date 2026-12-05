import { crashEn, crashFr } from "./locales/crash";
import type { en } from "./locales/en";

export type Messages = {
  [K in keyof typeof en]: (typeof en)[K] extends (...args: infer A) => string
    ? (...args: A) => string
    : (typeof en)[K] extends string
      ? string
      : { [P in keyof (typeof en)[K]]: string };
};

type LocaleKey = "en" | "fr";
const localeKey = (language: string): LocaleKey =>
  language.toLowerCase().startsWith("fr") ? "fr" : "en";

// Each language is its own file, so a phone downloads only the one it shows.
const loaders: Record<LocaleKey, () => Promise<Messages>> = {
  en: () => import("./locales/en").then((module) => module.en),
  fr: () => import("./locales/fr").then((module) => module.fr),
};
const loaded: Partial<Record<LocaleKey, Messages>> = {};
const loading: Partial<Record<LocaleKey, Promise<Messages>>> = {};

export const hasLocale = (language: string): boolean =>
  localeKey(language) in loaded;

/** Downloads a language once. A failed download can be tried again. */
export function loadLocale(language: string): Promise<Messages> {
  const key = localeKey(language);
  return (loading[key] ??= loaders[key]().then(
    (value) => (loaded[key] = value),
    (reason) => {
      delete loading[key];
      throw reason;
    },
  ));
}

/** The strings of a language that `loadLocale` has already downloaded. */
export const messages = (language: string): Messages => {
  const value = loaded[localeKey(language)];
  if (!value) throw new Error(`Language not loaded: ${language}`);
  return value;
};

/** The language to show before Home Assistant names the user's. */
export const browserLanguage = (): string =>
  document.documentElement.lang || navigator.language;

export const crashMessages = (language: string): typeof crashEn =>
  localeKey(language) === "fr" ? crashFr : crashEn;

export const locale = (language: string): string => {
  try {
    return Intl.getCanonicalLocales(language.replaceAll("_", "-"))[0] ?? "en";
  } catch {
    return "en";
  }
};
export function translatedState(
  table: Record<string, string>,
  state: string,
): string {
  return table[state] ?? table.unknown;
}

const numberFormats = new Map<string, Intl.NumberFormat>();

/**
 * A number formatter for these options, built once: constructing one costs
 * far more than formatting, and lists and charts format on every render.
 */
export function numberFormatter(
  language: string,
  options: Intl.NumberFormatOptions = {},
): Intl.NumberFormat {
  const key = `${locale(language)}|${JSON.stringify(options)}`;
  let format = numberFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale(language), options);
    numberFormats.set(key, format);
  }
  return format;
}

export function numberFormat(
  language: string,
  minimum: number,
  maximum = minimum,
) {
  const key = `${language}/${minimum}/${maximum}`;
  let format = numberFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale(language), {
      minimumFractionDigits: minimum,
      maximumFractionDigits: maximum,
      useGrouping: true,
    });
    numberFormats.set(key, format);
  }
  return format;
}
