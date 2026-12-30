import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { translate, type UiLang } from "./i18n";
import "./overlay.css";

type Quick = {
  state: string;
  text: string;
  error: string | null;
  level: number;
  elapsed: number;
};

const BARS = 26;
const EMPTY: Quick = { state: "idle", text: "", error: null, level: 0, elapsed: 0 };

function clock(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function Overlay() {
  const [quick, setQuick] = useState<Quick>(EMPTY);
  const [lang, setLang] = useState<UiLang>("en");
  const [phase, setPhase] = useState(0);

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
        setPhase((p) => p + 1);
      } catch {
        /* the window is being torn down */
      }
    };
    void tick();
    const id = window.setInterval(tick, 66);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  const t = (key: Parameters<typeof translate>[1]) => translate(lang, key);
  const amp = Math.min(1, quick.level * 3.4);

  const label = (() => {
    switch (quick.state) {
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

  const preview = (quick.text ?? "").trim();

  return (
    <div className={`pill state-${quick.state}`} dir={preview ? (/[a-zA-Z]/.test(preview) ? "auto" : "rtl") : "ltr"}>
      <div className="wave" aria-hidden="true">
        {Array.from({ length: BARS }, (_, i) => {
          const wave = Math.abs(Math.sin(i * 1.63 + phase * 0.55));
          const height = 12 + amp * (18 + 62 * wave);
          return <i key={i} style={{ height: `${Math.min(96, height)}%` }} />;
        })}
      </div>
      <div className="meta">
        <span className="status">
          {quick.state === "thinking" ? <span className="spin" /> : <i className="dot" />}
          {label}
        </span>
        <span className="timer">{quick.state === "recording" ? clock(quick.elapsed) : ""}</span>
      </div>
      {preview && (quick.state === "pasted" || quick.state === "copied") && (
        <div className="preview">{preview.length > 90 ? `${preview.slice(0, 90)}…` : preview}</div>
      )}
      {quick.state === "error" && quick.error && <div className="preview error">{quick.error.slice(0, 90)}</div>}
    </div>
  );
}

createRoot(document.getElementById("overlay-root") as HTMLElement).render(<Overlay />);
