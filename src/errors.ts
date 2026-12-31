import { translate, type TKey, type UiLang } from "./i18n";

export function errorText(lang: UiLang, err: unknown): string {
  const raw = typeof err === "string" ? err : err instanceof Error ? err.message : String(err);
  const key: TKey | null = raw.includes("err/model_missing")
    ? "error.noModel"
    : raw.includes("err/vad_missing")
      ? "error.noVad"
      : raw.includes("err/no_device") || raw.includes("err/mic")
        ? "error.noMic"
        : raw.includes("err/quick_active")
          ? "error.quickActive"
          : null;
  if (key) return translate(lang, key);
  const clean = raw.replace(/^err\//, "");
  return `${translate(lang, "error.generic")} — ${clean}`;
}
