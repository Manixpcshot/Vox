import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type Catalog, type PartialEvent, type Settings } from "../bridge";
import { LANG_NAMES, translate, type TKey, type UiLang } from "../i18n";
import { errorText } from "../errors";

type Props = {
  lang: UiLang;
  settings: Settings;
  catalog: Catalog | null;
  save: (patch: Partial<Settings>) => Promise<void>;
  onGoModels: () => void;
  notify: (msg: string, error?: boolean) => void;
};

type Phase = "idle" | "recording" | "processing";

const BARS = 14;

export default function Dictate({ lang, settings, catalog, save, onGoModels, notify }: Props) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [text, setText] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [meta, setMeta] = useState<{ duration: number; ms: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const startedAt = useRef(0);
  const t = (key: TKey, vars?: Record<string, string>) => translate(lang, key, vars);

  const activePack = catalog?.packs.find((p) => p.id === settings.pack) ?? null;
  const known = catalog !== null;
  const ready = !known || Boolean(activePack?.installed && catalog?.components.vad);
  const blocked = known && !ready;

  useEffect(() => {
    let un: (() => void) | undefined;
    listen<PartialEvent>("vox://partial", (event) => setText(event.payload.text))
      .then((f) => (un = f))
      .catch(() => undefined);
    return () => un?.();
  }, []);

  // Keep the chosen language inside whatever the active pack actually offers.
  useEffect(() => {
    const packLangs = activePack?.langs ?? [];
    if (packLangs.length > 0 && !packLangs.includes(settings.lang)) {
      void save({ lang: packLangs[0] });
    }
  }, [activePack, settings.lang, save]);

  useEffect(() => {
    if (phase !== "recording") return;
    const id = window.setInterval(() => {
      setElapsed((Date.now() - startedAt.current) / 1000);
      api
        .level()
        .then((v) => setLevel(Number.isFinite(v) ? v : 0))
        .catch(() => undefined);
    }, 90);
    return () => window.clearInterval(id);
  }, [phase]);

  const start = useCallback(async () => {
    setText("");
    setMeta(null);
    setElapsed(0);
    try {
      await api.startRecording();
      startedAt.current = Date.now();
      setPhase("recording");
    } catch (e) {
      notify(errorText(lang, e), true);
    }
  }, [lang, notify]);

  const stop = useCallback(async () => {
    setPhase("processing");
    setLevel(0);
    try {
      const result = await api.stopRecording();
      setText(result.text);
      setMeta({ duration: result.duration, ms: result.ms });
    } catch (e) {
      notify(errorText(lang, e), true);
    } finally {
      setPhase("idle");
    }
  }, [lang, notify]);

  const cancel = useCallback(async () => {
    try {
      await api.cancelRecording();
    } catch {
      /* ignore */
    }
    setPhase("idle");
    setLevel(0);
    setElapsed(0);
  }, []);

  const copy = useCallback(async () => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      notify(t("error.generic"), true);
    }
  }, [text, notify, lang]);

  const saveTxt = useCallback(async () => {
    if (!text) return;
    try {
      await api.saveText(text);
      notify(t("dictate.saved"));
    } catch (e) {
      notify(errorText(lang, e), true);
    }
  }, [text, notify, lang]);

  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const langs = activePack?.langs ?? [];

  return (
    <div className="wrap">
      <div>
        <h1 className="page-title">{t("dictate.title")}</h1>
        <p className="page-sub">{t("dictate.subtitle")}</p>
      </div>

      {blocked && (
        <div className="card" style={{ borderColor: "rgba(255,178,122,.5)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span className="badge missing">{t("models.absent")}</span>
            <span style={{ fontSize: 13 }}>{t("dictate.missing")}</span>
            <button className="btn primary" style={{ marginInlineStart: "auto" }} onClick={onGoModels}>
              {t("dictate.getPack")}
            </button>
          </div>
        </div>
      )}

      <div className="dictate-grid">
        <div className="card recorder">
          <div className="lang-row">
            {langs.map((code) => (
              <button
                key={code}
                className={`lang-chip ${settings.lang === code ? "active" : ""}`}
                onClick={() => save({ lang: code })}
                disabled={phase !== "idle"}
              >
                {LANG_NAMES[code] ?? code}
              </button>
            ))}
          </div>

          <div className="mic-wrap">
            <div
              className="mic-ring outer"
              style={{ transform: `scale(${1 + level * 0.28})`, opacity: 0.35 + level * 0.5 }}
            />
            <div className="mic-ring" style={{ transform: `scale(${1 + level * 0.14})`, opacity: 0.5 }} />
            <button
              className={`mic ${phase === "recording" ? "recording" : ""}`}
              onClick={() => (phase === "recording" ? undefined : start())}
              disabled={phase === "processing" || !ready}
              aria-label={t("dictate.record")}
              onContextMenu={(e) => {
                e.preventDefault();
                if (phase === "recording") cancel();
              }}
            >
              {phase === "processing" ? (
                <span className="spinner" />
              ) : (
                <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
                  <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z" />
                  <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
                </svg>
              )}
            </button>
          </div>

          <div className="timer">{mmss(elapsed)}</div>

          <div className="level" aria-hidden>
            {Array.from({ length: BARS }).map((_, i) => {
              const mid = 1 - Math.abs(i - (BARS - 1) / 2) / (BARS / 2);
              const h = phase === "recording" ? 4 + level * (10 + mid * 26) : 4;
              return <span key={i} style={{ height: h }} />;
            })}
          </div>

          <div className="status-line">
            {phase === "recording" ? t("dictate.recording") : phase === "processing" ? t("dictate.processing") : t("dictate.empty")}
          </div>

          <div style={{ display: "flex", gap: 8, width: "100%" }}>
            {phase === "recording" ? (
              <>
                <button className="btn primary" style={{ flex: 1 }} onClick={stop}>
                  {t("dictate.stop")}
                </button>
                <button className="ghost" onClick={cancel}>
                  {t("dictate.cancel")}
                </button>
              </>
            ) : (
              <button className="btn primary" style={{ flex: 1 }} onClick={start} disabled={phase === "processing" || !ready}>
                {t("dictate.record")}
              </button>
            )}
          </div>
        </div>

        <div className="card transcript-card">
          <div className="transcript-head">
            <h3>{t("dictate.transcript")}</h3>
            <div className="transcript-meta">
              {phase === "processing" && (
                <>
                  <span className="spinner" />
                  <span>{t("dictate.processing")}</span>
                </>
              )}
              {meta && (
                <>
                  <span>
                    {t("dictate.duration")} {meta.duration.toFixed(1)}s
                  </span>
                  <span>
                    {words} {t("dictate.words")}
                  </span>
                  {meta.ms > 0 && <span>{Math.round(meta.duration / (meta.ms / 1000))}×</span>}
                </>
              )}
            </div>
          </div>

          <div className={`transcript-body ${text ? "" : "empty"}`} dir={settings.lang === "fa" ? "rtl" : "ltr"}>
            {text || t("dictate.placeholder")}
            {phase === "processing" && text && <span className="caret" />}
          </div>

          <div className="transcript-actions">
            <button className="ghost" onClick={copy} disabled={!text}>
              {copied ? t("dictate.copied") : t("dictate.copy")}
            </button>
            <button className="ghost" onClick={saveTxt} disabled={!text}>
              {t("dictate.export")}
            </button>
            <button
              className="ghost danger"
              onClick={() => {
                setText("");
                setMeta(null);
              }}
              disabled={!text || phase !== "idle"}
            >
              {t("dictate.clear")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
