import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type Catalog, type PartialEvent, type Settings } from "../bridge";
import { LANG_NAMES, translate, type TKey, type UiLang } from "../i18n";
import { errorText } from "../errors";
import { Icon } from "./Icons";

type Props = {
  lang: UiLang;
  settings: Settings;
  catalog: Catalog | null;
  save: (patch: Partial<Settings>) => Promise<void>;
  onGoModels: () => void;
  notify: (msg: string, error?: boolean) => void;
};

type Phase = "idle" | "recording" | "processing";

const BARS = 17;

export default function Dictate({ lang, settings, catalog, save, onGoModels, notify }: Props) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [text, setText] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [tick, setTick] = useState(0);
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
      setTick((value) => value + 1);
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
      if (!result.text.trim()) notify(t("dictate.empty"));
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
      notify(translate(lang, "error.generic"), true);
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

  const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const langs = activePack?.langs ?? [];
  const amp = Math.min(1, level * 2.6);
  const recording = phase === "recording";

  return (
    <div className="page">
      <div>
        <h1 className="title">{t("dictate.title")}</h1>
        <p className="sub">{t("dictate.subtitle")}</p>
      </div>

      {blocked && (
        <div className="glass" style={{ padding: 16, borderColor: "color-mix(in srgb, var(--warn) 45%, transparent)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span className="badge warn">
              <Icon name="alert" size={12} />
              {t("models.absent")}
            </span>
            <span style={{ fontSize: 13 }}>{t("dictate.missing")}</span>
            <span className="spacer" />
            <button className="btn primary" onClick={onGoModels}>
              <Icon name="layers" size={15} />
              {t("dictate.getPack")}
            </button>
          </div>
        </div>
      )}

      <div className="dictate">
        <div className="glass recorder">
          <div style={{ display: "flex", alignItems: "center", gap: 7, color: "var(--muted)", fontSize: 11 }}>
            <Icon name="globe" size={13} />
            {t("dictate.language")}
          </div>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "center" }}>
            {langs.map((code) => (
              <button
                key={code}
                className={`chip ${settings.lang === code ? "active" : ""}`}
                onClick={() => save({ lang: code })}
                disabled={phase !== "idle"}
              >
                {LANG_NAMES[code] ?? code}
              </button>
            ))}
            {langs.length === 0 && <span className="badge plain">—</span>}
          </div>

          <div className={`orb ${recording ? "recording" : ""}`}>
            <div className="orb-halo" style={{ transform: `scale(${1 + amp * 0.32})`, opacity: 0.2 + amp * 0.5 }} />
            <div className="orb-dash" />
            <div className="orb-ring" style={{ transform: `scale(${1 + amp * 0.12})` }} />
            <div className="orb-ping" />
            <div className="orb-ping two" />
            <button
              className={`orb-core ${recording ? "recording" : ""}`}
              onClick={() => (recording ? undefined : start())}
              disabled={phase === "processing" || blocked}
              aria-label={t("dictate.record")}
              onContextMenu={(e) => {
                e.preventDefault();
                if (recording) cancel();
              }}
            >
              {phase === "processing" ? (
                <span className="spinner" style={{ width: 26, height: 26, borderWidth: 3 }} />
              ) : (
                <Icon name={recording ? "stop" : "mic"} size={recording ? 30 : 44} stroke={1.7} />
              )}
            </button>
          </div>

          <div className="timer">
            {recording && <span className="rec-dot" />}
            {mmss(elapsed)}
          </div>

          <div className={`wave ${recording ? "" : "idle"}`} aria-hidden>
            {Array.from({ length: BARS }).map((_, i) => {
              const mid = 1 - Math.abs(i - (BARS - 1) / 2) / (BARS / 2);
              const wobble = 0.45 + 0.55 * Math.abs(Math.sin(tick * 0.42 + i * 0.85));
              const height = recording ? Math.max(4, amp * (10 + mid * 30) * wobble) : 4 + mid * 3;
              return <span key={i} style={{ height }} />;
            })}
          </div>

          <div className="status">
            {recording ? (
              <>
                <span className="rec-dot" style={{ width: 6, height: 6 }} />
                {t("dictate.recording")}
              </>
            ) : phase === "processing" ? (
              <>
                <span className="spinner" />
                {t("dictate.processing")}
              </>
            ) : (
              t("dictate.empty")
            )}
          </div>

          <div className="recorder-actions">
            {recording ? (
              <>
                <button className="btn primary" onClick={stop}>
                  <Icon name="stop" size={14} />
                  {t("dictate.stop")}
                </button>
                <button className="btn ghost" onClick={cancel}>
                  <Icon name="close" size={14} />
                  {t("dictate.cancel")}
                </button>
              </>
            ) : (
              <button className="btn primary" onClick={start} disabled={phase === "processing" || blocked}>
                <Icon name="mic" size={15} />
                {t("dictate.record")}
              </button>
            )}
          </div>
        </div>

        <div className="glass transcript">
          <div className="transcript-head">
            <span className="label">
              <Icon name="file" size={13} />
              {t("dictate.transcript")}
            </span>
            <div className="transcript-meta">
              {phase === "processing" && (
                <>
                  <span className="spinner" />
                  <span className="pill">{t("dictate.processing")}</span>
                </>
              )}
              {meta && (
                <>
                  <span className="pill">{meta.duration.toFixed(1)}s</span>
                  <span className="pill">
                    {words} {t("dictate.words")}
                  </span>
                  {meta.ms > 0 && meta.duration > 0.5 && (
                    <span className="pill">×{Math.max(1, Math.round(meta.duration / (meta.ms / 1000)))}</span>
                  )}
                </>
              )}
            </div>
          </div>

          <div className={`transcript-body ${text ? "" : "empty"}`} dir={settings.lang === "fa" ? "rtl" : "ltr"}>
            {text || t("dictate.placeholder")}
            {phase === "processing" && text && <span className="caret" />}
          </div>

          <div className="transcript-actions">
            <button className="btn" onClick={copy} disabled={!text}>
              <Icon name={copied ? "check" : "copy"} size={14} />
              {copied ? t("dictate.copied") : t("dictate.copy")}
            </button>
            <button className="btn" onClick={saveTxt} disabled={!text}>
              <Icon name="file" size={14} />
              {t("dictate.export")}
            </button>
            <span className="spacer" />
            <button
              className="btn ghost danger"
              onClick={() => {
                setText("");
                setMeta(null);
              }}
              disabled={!text || phase !== "idle"}
            >
              <Icon name="trash" size={14} />
              {t("dictate.clear")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
