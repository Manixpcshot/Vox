import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { translate, type TKey, type UiLang } from "./i18n";
import "./overlay.css";

type Quick = {
  state: string;
  text: string;
  error: string | null;
  level: number;
  elapsed: number;
  hotkey: string;
  mode: string;
  autoStop: boolean;
  live: boolean;
  liveIdle: number;
};

const EMPTY: Quick = {
  state: "idle",
  text: "",
  error: null,
  level: 0,
  elapsed: 0,
  hotkey: "",
  mode: "toggle",
  autoStop: true,
  live: false,
  liveIdle: 25,
};

const BARS = 30;

function clock(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${(whole % 60).toString().padStart(2, "0")}`;
}

function Overlay() {
  const [quick, setQuick] = useState<Quick>(EMPTY);
  const [lang, setLang] = useState<UiLang>("en");
  const [phase, setPhase] = useState(0);
  const smooth = useRef(0);

  useEffect(() => {
    invoke<{ uiLang: string }>("get_settings")
      .then((settings) => setLang(settings.uiLang === "fa" ? "fa" : "en"))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const next = await invoke<Quick>("quick_state");
        if (!alive) return;
        setQuick(next);
        setPhase((value) => value + 1);
      } catch {
        /* window is going away */
      }
    };
    void tick();
    const id = window.setInterval(tick, 66);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  const t = (key: TKey, vars?: Record<string, string>) => translate(lang, key, vars);
  const recording = quick.state === "recording";
  // A live session keeps the pill up between phrases, so it counts as "on air".
  const live = quick.state === "live";
  const onAir = recording || live;

  // Gentle follow of the input peak so the wave breathes instead of flickering.
  const target = Math.min(1, quick.level * 3.1);
  smooth.current = smooth.current * 0.55 + target * 0.45;
  const level = onAir ? smooth.current : Math.min(smooth.current, 0.12);

  const label = (() => {
    switch (quick.state) {
      case "live":
        return t("quick.live");
      case "recording":
        return t("quick.listening");
      case "thinking":
        return t("quick.thinking");
      case "pasted":
        return t("quick.pasted");
      case "copied":
        return t("quick.copied");
      case "empty":
        return t("quick.empty");
      case "error":
        return t("quick.failed");
      default:
        return "";
    }
  })();

  const hint = (() => {
    if (live) {
      const stop = quick.hotkey
        ? t("quick.hintLive", { k: quick.hotkey.replace(/\+Key/, "+").replace(/^Key/, "") })
        : "";
      return [stop, t("quick.hintLiveIdle", { n: String(quick.liveIdle) })].filter(Boolean).join(" · ");
    }
    if (!recording) return "";
    const stop =
      quick.mode === "hold"
        ? t("quick.hintHold")
        : quick.hotkey
          ? t("quick.hintPress", { k: quick.hotkey.replace(/\+Key/, "+").replace(/^Key/, "") })
          : "";
    const pause = quick.autoStop ? t("quick.hintPause") : "";
    return [stop, pause].filter(Boolean).join(" · ");
  })();

  const preview = (quick.text ?? "").trim();
  // Live keeps a running preview of what has already been said.
  const showPreview =
    ((quick.state === "pasted" || quick.state === "copied") && preview.length > 0) ||
    ((live || quick.state === "thinking") && quick.live && preview.length > 0);

  return (
    <div
      className="pill"
      data-state={quick.state}
      style={{ "--level": level.toFixed(3) } as React.CSSProperties}
    >
      <div className="top">
        <span className="orb" aria-hidden="true">
          {quick.state === "thinking" ? (
            <span className="spinner" />
          ) : quick.state === "pasted" || quick.state === "copied" ? (
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4.5 12.6 9.4 17.5 19.5 6.6" />
            </svg>
          ) : quick.state === "error" ? (
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          ) : (
            <i className="dot" />
          )}
        </span>

        <div className="wave" aria-hidden="true">
          {Array.from({ length: BARS }, (_, index) => {
            const center = Math.abs(index - (BARS - 1) / 2) / ((BARS - 1) / 2);
            const envelope = 1 - center * 0.55;
            const wobble = 0.45 + 0.55 * Math.abs(Math.sin(index * 1.37 + phase * 0.42));
            const height = 8 + level * envelope * wobble * 88;
            return <i key={index} style={{ height: `${Math.max(6, Math.min(100, height))}%` }} />;
          })}
        </div>

        {live && (
          <span className="live-tag">
            <i />
            LIVE
          </span>
        )}
        <span className="timer">{onAir ? clock(quick.elapsed) : ""}</span>
      </div>

      <div className="foot">
        <span className="label">{label}</span>
        <span className="hint">{hint}</span>
      </div>

      {showPreview && (
        <div className="preview" dir="auto">
          {preview.length > 92 ? `${preview.slice(0, 92)}…` : preview}
        </div>
      )}
      {quick.state === "error" && quick.error && <div className="preview error">{quick.error.slice(0, 92)}</div>}
    </div>
  );
}

createRoot(document.getElementById("overlay-root") as HTMLElement).render(<Overlay />);
