/**
 * Both languages side by side: `l("中文", "English")`. A text without its translation cannot be written this way,
 * so there is no table to fall behind.
 */
import { useLocale, type Locale } from "@xueness/host";

export interface Text { zh: string; en: string }
export interface Tr {
  locale: Locale;
  l(zh: string, en: string): string;
  /** A text that carries both languages itself (from the plugin's backend or the lessons). */
  pick(text: Text | null | undefined): string;
}
export function useTr(): Tr {
  const locale = useLocale();
  return { locale, l: (zh, en) => locale === "en" ? en : zh, pick: (text) => text ? locale === "en" ? text.en : text.zh : "" };
}

export const gigabytes = (bytes: number): string => bytes >= 1e10 ? `${Math.round(bytes / 1e9)} GB` : bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
/** "just now", "3 hours ago", for lists that are read live. */
export function ago(at: number, l: Tr["l"], now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - at) / 60_000)), hours = Math.floor(minutes / 60), days = Math.floor(hours / 24);
  return minutes < 2 ? l("刚刚", "just now") : hours < 1 ? l(`${minutes} 分钟前`, `${minutes} minutes ago`) : days < 1 ? l(`${hours} 小时前`, hours === 1 ? "an hour ago" : `${hours} hours ago`) : l(`${days} 天前`, days === 1 ? "yesterday" : `${days} days ago`);
}
/** Minutes and seconds; hours only when there are any. */
export function duration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000)), minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
  return hours ? `${hours}:${String(minutes % 60).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}` : `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}
