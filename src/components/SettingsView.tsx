import { useCallback, useEffect, useRef, useState } from "react";
import { api, type AppInfo, type Inputs, type Settings } from "../bridge";
import { translate, type TKey, type UiLang } from "../i18n";
import { errorText } from "../errors";
import { THEMES } from "../theme";
import Motif from "./Motif";
import { formatBytes, relativeTime } from "../time";
import type { UpdaterInfo } from "../updater";
import { Icon } from "./Icons";

type Props = {
  lang: UiLang;
  settings: Settings;
  info: AppInfo | null;
  updater: UpdaterInfo;
  save: (patch: Partial<Settings>) => Promise<void>;
  onCheckUpdate: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
  notify: (msg: string, error?: boolean) => void;
};

const REPO = "https://github.com/Manixpcshot/Vox";
const TINYASR = "https://github.com/dkaraush/tinyasr";

export default function SettingsView({
  lang,
  settings,
  info,
  updater,
  save,
  onCheckUpdate,
  onInstallUpdate,
  notify,
}: Props) {
  const [checking, setChecking] = useState(false);
  const [devices, setDevices] = useState<Inputs | null>(null);
  const [testing, setTesting] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [showNotes, setShowNotes] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const captureTimer = useRef<number | undefined>(undefined);
  const t = (key: TKey, vars?: Record<string, string>) => translate(lang, key, vars);

  useEffect(() => {
    api
      .listInputs()
      .then(setDevices)
      .catch(() => setDevices({ devices: [], default: null }));
  }, []);

  useEffect(() => {
    if (!testing) return;
    const id = window.setInterval(() => {
      api
        .monitorLevel()
        .then((value) => setMicLevel(Number.isFinite(value) ? value : 0))
        .catch(() => undefined);
    }, 80);
    return () => window.clearInterval(id);
  }, [testing]);

  // Never leave the microphone open when the page goes away.
  useEffect(() => {
    return () => {
      void api.stopMonitor().catch(() => undefined);
    };
  }, []);

  const stopTest = useCallback(async () => {
    setTesting(false);
    setMicLevel(0);
    await api.stopMonitor().catch(() => undefined);
  }, []);

  const toggleTest = useCallback(async () => {
    if (testing) {
      await stopTest();
      return;
    }
    try {
      await api.startMonitor(settings.micDevice, settings.micGain);
      setTesting(true);
    } catch (e) {
      notify(errorText(lang, e), true);
    }
  }, [testing, settings.micDevice, settings.micGain, stopTest, notify, lang]);

  const changeMic = useCallback(
    async (patch: Partial<Settings>) => {
      await save(patch);
      if (testing) {
        const device = patch.micDevice ?? settings.micDevice;
        const gain = patch.micGain ?? settings.micGain;
        api.startMonitor(device, gain).catch(() => undefined);
      }
    },
    [save, testing, settings.micDevice, settings.micGain],
  );

  // Capture the next physical key combination as the dictation shortcut.
  useEffect(() => {
    if (!capturing) return;
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setCapturing(false);
        return;
      }
      const code = event.code;
      if (/^(Control|Alt|Shift|Meta)(Left|Right)$/.test(code)) return;
      const mods: string[] = [];
      if (event.ctrlKey) mods.push("Ctrl");
      if (event.altKey) mods.push("Alt");
      if (event.shiftKey) mods.push("Shift");
      if (event.metaKey) mods.push("Super");
      const isFunctionKey = /^F\d{1,2}$/.test(code);
      if (mods.length === 0 && !isFunctionKey) {
        notify(t("settings.hotkeyNeedsMod"), true);
        return;
      }
      setCapturing(false);
      window.clearTimeout(captureTimer.current);
      void save({ hotkey: [...mods, code].join("+") });
    };
    window.addEventListener("keydown", onKey, true);
    // Safety: never stay stuck in capture mode.
    captureTimer.current = window.setTimeout(() => setCapturing(false), 12000);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.clearTimeout(captureTimer.current);
    };
  }, [capturing, save, notify, t]);

  const shortcutKeys = settings.hotkey ? settings.hotkey.split("+") : [];

  const refreshIcons = async () => {
    try {
      await api.refreshIcons();
      notify(t("settings.iconsDone"));
    } catch (e) {
      notify(errorText(lang, e), true);
    }
  };

  const check = async () => {
    setChecking(true);
    try {
      await onCheckUpdate();
    } finally {
      setChecking(false);
    }
  };

  const deviceList = devices?.devices ?? [];
  const knownDevice = deviceList.includes(settings.micDevice);
  const meter = Math.round(Math.min(1, micLevel * 2.4) * 100);

  const updateState = (() => {
    switch (updater.status) {
      case "checking":
        return { tone: "busy", text: t("settings.updChecking") };
      case "latest":
        return { tone: "ok", text: t("settings.updCurrent") };
      case "available":
        return { tone: "new", text: t("settings.updReady", { v: updater.version ?? "" }) };
      case "downloading":
        return {
          tone: "busy",
          text: t("settings.updDownloading", {
            pct: String(Math.round(updater.pct * 100)),
            size: formatBytes(updater.downloaded),
          }),
        };
      case "installing":
        return { tone: "busy", text: t("settings.updInstalling") };
      case "error":
        return { tone: "err", text: t("settings.updError") };
      default:
        return { tone: "", text: t("settings.updNever") };
    }
  })();

  const canInstall = updater.status === "available";
  const downloading = updater.status === "downloading" || updater.status === "installing";

  return (
    <div className="page">
      <h1 className="title">{t("settings.title")}</h1>

      {/* ---------------- microphone ---------------- */}
      <div className="glass" style={{ padding: "6px 20px 14px" }}>
        <div className="row">
          <div className="row-label">
            <b>
              {t("settings.mic")}
              <span className="row-icon">
                <Icon name="mic" size={13} />
              </span>
            </b>
            <small>{devices?.default ? `${t("settings.micDefault")}: ${devices.default}` : t("settings.micNoDevices")}</small>
          </div>
          <button className={`btn ${testing ? "primary" : ""}`} onClick={toggleTest} disabled={deviceList.length === 0}>
            <Icon name={testing ? "stop" : "mic"} size={14} />
            {testing ? t("settings.micStop") : t("settings.micTest")}
          </button>
        </div>

        <div className="row">
          <div className="row-label">
            <b>{t("settings.micDevice")}</b>
            <small>{testing ? t("settings.micTestHint") : t("settings.micPermission")}</small>
          </div>
          <select
            className="select"
            value={settings.micDevice}
            onChange={(e) => changeMic({ micDevice: e.target.value })}
            disabled={deviceList.length === 0}
          >
            <option value="">{t("settings.micDefault")}</option>
            {deviceList.map((device) => (
              <option key={device} value={device}>
                {device}
              </option>
            ))}
            {!knownDevice && settings.micDevice !== "" && (
              <option value={settings.micDevice}>{settings.micDevice}</option>
            )}
          </select>
        </div>

        <div className="row">
          <div className="row-label">
            <b>{t("settings.micGain")}</b>
            <small>{t("settings.micGainHint")}</small>
          </div>
          <input
            className="range"
            type="range"
            min={0.5}
            max={3}
            step={0.1}
            value={settings.micGain}
            onChange={(e) => changeMic({ micGain: Number(e.target.value) })}
          />
          <span className="range-val">{settings.micGain.toFixed(1)}×</span>
        </div>

        <div className="row" style={{ paddingBottom: 6 }}>
          <div className="meter" style={{ flex: 1 }}>
            <i style={{ width: `${Math.max(testing ? 2 : 0, meter)}%` }} />
          </div>
          <span className="range-val">{testing ? `${meter}%` : "—"}</span>
        </div>
      </div>

      {/* ---------------- quick dictation ---------------- */}
      <div className="glass" style={{ padding: "6px 20px 14px" }}>
        <div className="row">
          <div className="row-label">
            <b>
              {t("settings.quick")}
              <span className="row-icon">
                <Icon name="sparkles" size={13} />
              </span>
            </b>
            <small>{t("settings.quickHint")}</small>
          </div>
          <div className="upd-actions">
            <button className={`btn ${capturing ? "primary" : ""}`} onClick={() => setCapturing((v) => !v)}>
              <Icon name="wave" size={14} />
              {capturing ? t("settings.hotkeyRecording") : t("settings.hotkeyChange")}
            </button>
            <button className="btn" onClick={() => api.quickDictate()} title={t("settings.quickTest")}>
              <Icon name="mic" size={14} />
              {t("settings.quickTest")}
            </button>
          </div>
        </div>

        <div className="row">
          <div className="row-label">
            <b>{t("settings.hotkey")}</b>
            <small>{t("settings.trayHint")}</small>
          </div>
          <div className="keys">
            {shortcutKeys.length === 0 ? (
              <span className="key muted">—</span>
            ) : (
              shortcutKeys.map((key, index) => (
                <kbd className="key" key={`${key}-${index}`}>
                  {key.replace(/^Key/, "").replace(/^Digit/, "")}
                </kbd>
              ))
            )}
            <button
              className="btn ghost"
              onClick={() => save({ hotkey: "Ctrl+Alt+Space" })}
              title={t("settings.hotkeyReset")}
            >
              <Icon name="refresh" size={13} />
            </button>
          </div>
        </div>

        <div className="row">
          <div className="row-label">
            <b>{t("settings.autoPaste")}</b>
            <small>{t("settings.autoPasteHint")}</small>
          </div>
          <button
            className={`switch ${settings.autoPaste ? "on" : ""}`}
            onClick={() => save({ autoPaste: !settings.autoPaste })}
            aria-label={t("settings.autoPaste")}
          />
        </div>
      </div>

      {/* ---------------- updates ---------------- */}
      <div className="glass" style={{ padding: "6px 20px 14px" }}>
        <div className="row">
          <div className="row-label">
            <b>
              {t("settings.updates")}
              <span className="row-icon">
                <Icon name="refresh" size={13} />
              </span>
            </b>
            <small>
              {t("settings.updInstalled")}: <span className="mono">{info?.version ?? "—"}</span>
              {" · "}
              {updater.lastCheck
                ? t("settings.updLast", { when: relativeTime(lang, updater.lastCheck) })
                : t("settings.updNever")}
            </small>
          </div>
          <div className="upd-actions">
            {canInstall && (
              <button className="btn primary" onClick={onInstallUpdate} disabled={downloading}>
                <Icon name="download" size={14} />
                {t("settings.updInstall")}
              </button>
            )}
            <button className="btn" onClick={check} disabled={checking || downloading}>
              <Icon name="refresh" size={14} />
              {checking ? t("settings.checking") : t("settings.updCheckNow")}
            </button>
          </div>
        </div>

        <div className="row" style={{ paddingBlock: 10 }}>
          <div className={`upd-state ${updateState.tone}`}>
            <i />
            <span>{updateState.text}</span>
          </div>
          <span className="spacer" />
          {updater.status === "available" && updater.notes && (
            <button className="btn ghost" onClick={() => setShowNotes((v) => !v)}>
              <Icon name="file" size={13} />
              {showNotes ? t("settings.updHideNotes") : t("settings.updNotes")}
            </button>
          )}
        </div>

        {downloading && (
          <div className="bar" style={{ marginBottom: 10 }}>
            <i style={{ width: `${Math.max(3, Math.round(updater.pct * 100))}%` }} />
          </div>
        )}

        {showNotes && updater.notes && (
          <div className="notes" dir="ltr">
            {updater.notes}
          </div>
        )}

        {updater.status === "error" && updater.error && (
          <div className="notes err" dir="ltr">
            {updater.error}
          </div>
        )}

        <div className="row" style={{ paddingBlock: 8, borderTop: "none" }}>
          <span className="pack-size">{t("settings.updSource")}</span>
        </div>
      </div>

      {/* ---------------- appearance ---------------- */}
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
                <Motif id={theme.motif} className="chip-motif" uid={`chip-${theme.id}`} />
                <div style={{ display: "flex", width: "100%", alignItems: "center", position: "relative" }}>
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

      {/* ---------------- recognition ---------------- */}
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

      {/* ---------------- about ---------------- */}
      <div className="glass" style={{ padding: "6px 20px 14px" }}>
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
            <b>{t("settings.icons")}</b>
            <small>{t("settings.iconsHint")}</small>
          </div>
          <button className="btn" onClick={refreshIcons}>
            <Icon name="refresh" size={14} />
            {t("settings.iconsRefresh")}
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
