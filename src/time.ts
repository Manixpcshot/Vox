import { translate, type UiLang } from "./i18n";

export function relativeTime(lang: UiLang, at?: number): string {
  if (!at) return "—";
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 45) return translate(lang, "time.justNow");
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return translate(lang, "time.minutes", { n: String(minutes) });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return translate(lang, "time.hours", { n: String(hours) });
  return translate(lang, "time.days", { n: String(Math.round(hours / 24)) });
}

export function formatBytes(bytes: number): string {
  if (!bytes) return "—";
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${Math.round(bytes / 1024)} KB`;
  return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
}
