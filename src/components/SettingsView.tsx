import { useState } from "react";
import { api, type AppInfo, type Settings } from "../bridge";
import { translate, type TKey, type UiLang } from "../i18n";
import { THEMES } from "../theme";
import { Icon } from "./Icons";

type Props = {
  lang: UiLang;
  settings: Settings;
  info: AppInfo | null;
  save: (patch: Partial<Settings>) => Promise<void>;
  onCheckUpdate: () => Promise<void>;
  notify: (msg: string, error?: boolean) => void;
};

const REPO = "https://github.com/Manixpcshot/Vox";
const TINYASR = "https://github.com/dkaraush/tinyasr";

export default function SettingsView({ lang, settings, info, save, onCheckUpdate, notify }: Props) {
  const [checking, setChecking] = useState(false);
  const t = (key: TKey, vars?: Record<string, string>) => translate(lang, key, vars);

  const check = async () => {
    setChecking(true);
    try {
      await onCheckUpdate();
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="page">
      <h1 className="title">{t("settings.title")}</h1>

      <div className="glass" style={{ padding: "6px 20px 14px" }}>
        <div className="row">
          <div className="row-label">
            <b>{t("settings.interface")}</b>
            <small>English · فارسی</small>
          </div>
          <div className="seg">
            <button className={settings.uiLang !== "fa" ? "active" : ""} onClick={() => save({ uiLang: "en" })}>
              English
            </button>
            <button className={settings.uiLang === "fa" ? "active" : ""} onClick={() => save({ uiLang: "fa" })}>
              فارسی
            </button>
          </div>
        </div>

        <div className="row" style={{ alignItems: "flex-start", flexDirection: "column", gap: 6 }}>
          <div className="row-label">
            <b>{t("settings.theme")}</b>
            <small>{t("settings.themeHint")}</small>
          </div>
          <div className="theme-grid" style={{ width: "100%" }}>
            {THEMES.map((theme) => (
              <button
                key={theme.id}
                className={`theme-chip ${settings.theme === theme.id ? "active" : ""}`}
                onClick={() => save({ theme: theme.id })}
              >
                <div style={{ display: "flex", width: "100%", alignItems: "center" }}>
                  <span className="theme-dots">
                    {theme.swatch.map((color) => (
                      <i key={color} style={{ background: color }} />
                    ))}
                  </span>
                  {settings.theme === theme.id && (
                    <span className="check">
                      <Icon name="check" size={15} />
                    </span>
                  )}
                </div>
                <b>{theme.name}</b>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="glass" style={{ padding: "6px 20px 14px" }}>
        <div className="row">
          <div className="row-label">
            <b>{t("settings.beam")}</b>
            <small>{t("settings.beamHint")}</small>
          </div>
          <input
            className="range"
            type="range"
            min={1}
            max={8}
            step={1}
            value={settings.beam}
            onChange={(e) => save({ beam: Number(e.target.value) })}
          />
          <span className="range-val">{settings.beam}</span>
        </div>

        <div className="row">
          <div className="row-label">
            <b>{t("settings.threads")}</b>
            <small>{t("settings.threadsHint")}</small>
          </div>
          <input
            className="range"
            type="range"
            min={1}
            max={16}
            step={1}
            value={settings.threads}
            onChange={(e) => save({ threads: Number(e.target.value) })}
          />
          <span className="range-val">{settings.threads}</span>
        </div>

        <div className="row">
          <div className="row-label">
            <b>{t("settings.keepAudio")}</b>
            <small>{t("settings.keepAudioHint")}</small>
          </div>
          <button
            className={`switch ${settings.keepAudio ? "on" : ""}`}
            onClick={() => save({ keepAudio: !settings.keepAudio })}
            aria-label={t("settings.keepAudio")}
          />
        </div>

        <div className="row">
          <div className="row-label">
            <b>{t("settings.autoUpdate")}</b>
            <small>{t("settings.autoUpdateHint")}</small>
          </div>
          <button
            className={`switch ${settings.autoUpdate ? "on" : ""}`}
            onClick={() => save({ autoUpdate: !settings.autoUpdate })}
            aria-label={t("settings.autoUpdate")}
          />
        </div>
      </div>

      <div className="glass" style={{ padding: "6px 20px 14px" }}>
        <div className="row">
          <div className="row-label">
            <b>{t("settings.version")}</b>
            <small className="mono">{info?.version ?? "—"}</small>
          </div>
          <button className="btn" onClick={check} disabled={checking}>
            <Icon name="refresh" size={14} />
            {checking ? t("settings.checking") : t("settings.checkNow")}
          </button>
        </div>
        <div className="row">
          <div className="row-label">
            <b>{t("settings.folder")}</b>
            <small className="mono">{info?.recordingsDir ?? "—"}</small>
          </div>
          <button
            className="btn"
            onClick={() =>
              info && api.openPath(info.recordingsDir).catch(() => notify(t("error.generic"), true))
            }
          >
            <Icon name="folder" size={14} />
            {t("settings.folder")}
          </button>
        </div>
        <div className="row">
          <div className="row-label">
            <b>{t("settings.source")}</b>
            <small>Vox · TinyASR (Telegram) · GPL-3.0</small>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn" onClick={() => api.openPath(REPO)}>
              <Icon name="github" size={14} />
              GitHub
            </button>
            <button className="btn" onClick={() => api.openPath(TINYASR)}>
              <Icon name="sparkles" size={14} />
              TinyASR
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
