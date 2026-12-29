import { useState } from "react";
import { api, type AppInfo, type Settings } from "../bridge";
import { translate, type TKey, type UiLang } from "../i18n";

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
    <div className="wrap">
      <h1 className="page-title">{t("settings.title")}</h1>

      <div className="card">
        <div className="setting">
          <div className="setting-label">
            <b>{t("settings.interface")}</b>
            <small>English · فارسی</small>
          </div>
          <div className="seg">
            <button className={settings.uiLang === "en" ? "active" : ""} onClick={() => save({ uiLang: "en" })}>
              English
            </button>
            <button className={settings.uiLang === "fa" ? "active" : ""} onClick={() => save({ uiLang: "fa" })}>
              فارسی
            </button>
          </div>
        </div>

        <div className="setting">
          <div className="setting-label">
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

        <div className="setting">
          <div className="setting-label">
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

        <div className="setting">
          <div className="setting-label">
            <b>{t("settings.keepAudio")}</b>
            <small>{t("settings.keepAudioHint")}</small>
          </div>
          <button
            className={`switch ${settings.keepAudio ? "on" : ""}`}
            onClick={() => save({ keepAudio: !settings.keepAudio })}
            aria-label={t("settings.keepAudio")}
          />
        </div>

        <div className="setting">
          <div className="setting-label">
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

      <div className="card">
        <div className="setting">
          <div className="setting-label">
            <b>{t("settings.version")}</b>
            <small className="mono">{info?.version ?? "—"}</small>
          </div>
          <button className="btn" onClick={check} disabled={checking}>
            {checking ? t("settings.checking") : t("settings.checkNow")}
          </button>
        </div>
        <div className="setting">
          <div className="setting-label">
            <b>{t("settings.folder")}</b>
            <small className="mono">{info?.recordingsDir ?? "—"}</small>
          </div>
          <button className="btn" onClick={() => info && api.openPath(info.recordingsDir).catch(() => notify(t("error.generic"), true))}>
            {t("settings.folder")}
          </button>
        </div>
        <div className="setting">
          <div className="setting-label">
            <b>{t("settings.source")}</b>
            <small>Vox · TinyASR (Telegram) · GPL-3.0</small>
          </div>
          <div className="about-grid">
            <button className="btn" onClick={() => api.openPath(REPO)}>
              GitHub
            </button>
            <button className="btn" onClick={() => api.openPath(TINYASR)}>
              TinyASR
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
