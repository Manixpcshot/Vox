import { useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  type AppInfo,
  type DownloadEvent,
  type Inputs,
  type MicReport,
  type ReplaceRule,
  type Settings,
  type TranslateReport,
} from "../bridge";
import { translate, type TKey, type UiLang } from "../i18n";
import { errorText } from "../errors";
import { THEMES } from "../theme";
import { formatBytes, relativeTime } from "../time";
import type { UpdaterInfo } from "../updater";
import { Icon, type IconName } from "./Icons";
import { listen } from "@tauri-apps/api/event";
import HotkeyField from "./HotkeyField";
import ReleaseNotes from "./ReleaseNotes";
import Motif from "./Motif";

type Props = {
  lang: UiLang;
  settings: Settings;
  info: AppInfo | null;
  updater: UpdaterInfo;
  save: (patch: Partial<Settings>) => Promise<void>;
  onCheckUpdate: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
  notify: (msg: string, error?: boolean) => void;
  initialSection?: Section;
};

export type Section =
  | "live"
  | "general"
  | "appearance"
  | "audio"
  | "dictation"
  | "recognition"
  | "updates"
  | "about";

const SECTIONS: { id: Section; label: TKey; icon: IconName }[] = [
  // Live sits first: it changes what the shortcut does, so it is the first thing
  // people should see about dictation.
  { id: "live", label: "set.section.live", icon: "wave" },
  { id: "general", label: "set.section.general", icon: "sliders" },
  { id: "appearance", label: "set.section.appearance", icon: "sparkles" },
  { id: "audio", label: "set.section.audio", icon: "mic" },
  { id: "dictation", label: "set.section.dictation", icon: "wave" },
  { id: "recognition", label: "set.section.recognition", icon: "cpu" },
  { id: "updates", label: "set.section.updates", icon: "refresh" },
  { id: "about", label: "set.section.about", icon: "info" },
];

/// Mirrors `catalog::MT`; the sizes are only the "not downloaded yet" hint.
const MT_MODELS: { id: string; label: TKey; bytes: number }[] = [
  { id: "whisper-base-q5_1", label: "settings.translateFast", bytes: 59_700_000 },
  { id: "whisper-small-q5_1", label: "settings.translateBetter", bytes: 190_000_000 },
];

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
  initialSection,
}: Props) {
  const [section, setSection] = useState<Section>(initialSection ?? "general");
  const [checking, setChecking] = useState(false);
  const [devices, setDevices] = useState<Inputs | null>(null);
  const [testing, setTesting] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [autostart, setAutostart] = useState(false);
  const [rules, setRules] = useState<ReplaceRule[]>(settings.dictionary ?? []);
  const [mt, setMt] = useState<TranslateReport | null>(null);
  const [calibrating, setCalibrating] = useState(false);
  const [micReport, setMicReport] = useState<MicReport | null>(null);
  const [mtJobs, setMtJobs] = useState<Record<string, { pct: number; phase: string }>>({});
  const testTimer = useRef<number | undefined>(undefined);
  const t = (key: TKey, vars?: Record<string, string>) => translate(lang, key, vars);

  useEffect(() => {
    if (initialSection) setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    api
      .listInputs()
      .then(setDevices)
      .catch(() => setDevices({ devices: [], default: null }));
    api.autostartEnabled().then(setAutostart).catch(() => undefined);
  }, []);

  useEffect(() => {
    setRules(settings.dictionary ?? []);
  }, [settings.dictionary]);

  const refreshMt = useCallback(() => {
    api.translateState().then(setMt).catch(() => setMt(null));
  }, []);

  useEffect(() => {
    if (section === "live") refreshMt();
  }, [section, refreshMt]);

  // Translation model downloads report through the same event the packs use.
  useEffect(() => {
    let un: (() => void) | undefined;
    listen<DownloadEvent>("vox://download", (event) => {
      const payload = event.payload;
      if (!payload.id.startsWith("whisper-")) return;
      setMtJobs((prev) => {
        const next = { ...prev };
        if (payload.done) {
          if (payload.error) next[payload.id] = { pct: 0, phase: "error" };
          else delete next[payload.id];
        } else {
          next[payload.id] = {
            pct: payload.total > 0 ? Math.min(0.98, payload.downloaded / payload.total) : 0,
            phase: payload.phase,
          };
        }
        return next;
      });
      if (payload.done && !payload.error) {
        refreshMt();
        void save({ translateModel: payload.id });
      }
    })
      .then((fn) => (un = fn))
      .catch(() => undefined);
    return () => un?.();
  }, [refreshMt, save]);

  useEffect(() => {
    if (!testing || section !== "audio") return;
    const id = window.setInterval(() => {
      api
        .monitorLevel()
        .then((value) => setMicLevel(Number.isFinite(value) ? value : 0))
        .catch(() => undefined);
    }, 80);
    testTimer.current = id;
    return () => window.clearInterval(id);
  }, [testing, section]);

  // Never leave the microphone open on tab change or unmount.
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

  useEffect(() => {
    if (section !== "audio" && testing) void stopTest();
  }, [section, testing, stopTest]);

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

  const toggleAutostart = async () => {
    const next = !autostart;
    try {
      await api.setAutostart(next);
      setAutostart(next);
      notify(t(next ? "settings.launchOn" : "settings.launchOff"));
    } catch (e) {
      notify(errorText(lang, e), true);
    }
  };

  const commitRules = useCallback(
    (next: ReplaceRule[]) => {
      setRules(next);
      const clean = next.filter((rule) => rule.from.trim() || rule.to.trim());
      void save({ dictionary: clean });
    },
    [save],
  );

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
    <div className="page settings-page">
      <h1 className="title">{t("settings.title")}</h1>

      <div className="settings-shell">
        <aside className="settings-nav">
          {SECTIONS.map((item) => (
            <button
              key={item.id}
              className={section === item.id ? "active" : ""}
              onClick={() => setSection(item.id)}
            >
              <Icon name={item.icon} size={15} />
              <span>{t(item.label)}</span>
            </button>
          ))}
        </aside>

        <div className="settings-panels" key={section}>
          {section === "live" && (
            <>
              <div className="glass panel">
                <div className="live-head">
                  <span className="live-badge">
                    <i />
                    LIVE
                  </span>
                  <div className="row-label">
                    <b>{t("settings.live")}</b>
                    <small>{t("settings.liveHint")}</small>
                  </div>
                  <button
                    className={`switch ${settings.live ? "on" : ""}`}
                    onClick={() =>
                      save(settings.live ? { live: false } : { live: true, dictation: "toggle" })
                    }
                    aria-label={t("settings.live")}
                  />
                </div>

                <div className="row">
                  <div className="row-label">
                    <b>{t("settings.liveType")}</b>
                    <small>{t("settings.liveTypeHint")}</small>
                  </div>
                  <button
                    className={`switch ${settings.liveType ? "on" : ""}`}
                    onClick={() => save({ liveType: !settings.liveType })}
                    aria-label={t("settings.liveType")}
                  />
                </div>

                <div className="row">
                  <div className="row-label">
                    <b>{t("settings.livePause", { ms: (settings.livePause / 1000).toFixed(2) })}</b>
                    <small>{t("settings.livePauseHint")}</small>
                  </div>
                  <input
                    className="range"
                    type="range"
                    min={250}
                    max={2000}
                    step={50}
                    value={settings.livePause}
                    onChange={(e) => save({ livePause: Number(e.target.value) })}
                  />
                  <span className="range-val">{(settings.livePause / 1000).toFixed(2)}s</span>
                </div>

                <div className="row">
                  <div className="row-label">
                    <b>{t("settings.liveIdle", { n: String(settings.liveIdle) })}</b>
                    <small>{t("settings.liveIdleHint")}</small>
                  </div>
                  <input
                    className="range"
                    type="range"
                    min={5}
                    max={120}
                    step={5}
                    value={settings.liveIdle}
                    onChange={(e) => save({ liveIdle: Number(e.target.value) })}
                  />
                  <span className="range-val">{settings.liveIdle}s</span>
                </div>

                <div className="row">
                  <div className="row-label">
                    <b>{t("settings.translate")}</b>
                    <small>
                      {settings.translate && !(mt?.models ?? []).some((model) => model.installed)
                        ? t("settings.translateMissing")
                        : t("settings.translateHint")}
                    </small>
                  </div>
                  <button
                    className={`switch ${settings.translate ? "on" : ""}`}
                    onClick={() => save({ translate: !settings.translate })}
                    aria-label={t("settings.translate")}
                  />
                </div>

                <div className="mt-list">
                  {MT_MODELS.map((model) => {
                    const info = mt?.models?.find((entry) => entry.id === model.id);
                    const job = mtJobs[model.id];
                    const active = settings.translateModel === model.id;
                    const installed = info?.installed ?? false;
                    return (
                      <div className={`mt-card ${active ? "active" : ""}`} key={model.id}>
                        <div className="mt-main">
                          <b>{t(model.label)}</b>
                          <small>
                            {installed && info
                              ? formatBytes(info.bytes)
                              : formatBytes(model.bytes)}
                          </small>
                        </div>

                        {job ? (
                          <div className="mt-progress">
                            <span style={{ width: `${Math.round(job.pct * 100)}%` }} />
                          </div>
                        ) : installed ? (
                          <div className="mt-actions">
                            {!active && (
                              <button className="btn tiny" onClick={() => save({ translateModel: model.id })}>
                                {t("settings.translateUse")}
                              </button>
                            )}
                            {active && <span className="mt-on">{t("settings.translateSelected")}</span>}
                            <button
                              className="icon-btn"
                              title={t("settings.translateDelete")}
                              onClick={() =>
                                api
                                  .deleteTranslate(model.id)
                                  .then(refreshMt)
                                  .catch(() => notify(t("error.generic"), true))
                              }
                            >
                              <Icon name="trash" size={13} />
                            </button>
                          </div>
                        ) : (
                          <button
                            className="btn tiny"
                            onClick={() =>
                              api
                                .downloadTranslate(model.id)
                                .then(refreshMt)
                                .catch((e) => notify(errorText(lang, e), true))
                            }
                          >
                            <Icon name="download" size={12} />
                            {t("settings.translateDownload")}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="row">
                  <div className="row-label">
                    <b>{t("settings.liveTry")}</b>
                    <small>{t("settings.liveTryHint")}</small>
                  </div>
                  <button
                    className="btn primary"
                    onClick={() => api.quickDictate().catch(() => notify(t("error.generic"), true))}
                  >
                    <Icon name="mic" size={14} />
                    {t("settings.liveTry")}
                  </button>
                </div>
              </div>

              <div className="glass panel live-note">
                <div className="row-label">
                  <b>{t("settings.liveTranslate")}</b>
                  <small>{t("settings.liveTranslateHint")}</small>
                  <small>{t("settings.translateNote")}</small>
                </div>
              </div>
            </>
          )}

          {section === "general" && (
            <>
              <div className="glass panel">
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
                <div className="row">
                  <div className="row-label">
                    <b>
                      {t("settings.launch")}
                      <span className="row-icon">
                        <Icon name="power" size={13} />
                      </span>
                    </b>
                    <small>{t("settings.launchHint")}</small>
                  </div>
                  <button
                    className={`switch ${autostart ? "on" : ""}`}
                    onClick={toggleAutostart}
                    aria-label={t("settings.launch")}
                  />
                </div>
                <div className="row">
                  <div className="row-label">
                    <b>{t("settings.behaviour")}</b>
                    <small>{t("settings.trayHint")}</small>
                  </div>
                  <span className="chip-soft">{t("settings.trayChip")}</span>
                </div>
              </div>
            </>
          )}

          {section === "appearance" && (
            <div className="glass panel">
              <div className="panel-head">
                <div className="row-label">
                  <b>{t("settings.theme")}</b>
                  <small>{t("settings.themeHint")}</small>
                </div>
              </div>
              <div className="theme-grid">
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
          )}

          {section === "audio" && (
            <div className="glass panel">
              <div className="row">
                <div className="row-label">
                  <b>{t("settings.micDevice")}</b>
                  <small>
                    {devices?.default
                      ? `${t("settings.micDefault")}: ${devices.default}`
                      : t("settings.micNoDevices")}
                  </small>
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

              <div className="calib">
                <div className="calib-head">
                  <div className="row-label">
                    <b>{t("settings.calib")}</b>
                    <small>
                      {calibrating
                        ? t("settings.calibRunning")
                        : micReport
                          ? t("settings.calibResult", {
                              noise: `${Math.round(micReport.noise * 100)}%`,
                              peak: `${Math.round(micReport.peak * 100)}%`,
                            })
                          : t("settings.calibHint")}
                    </small>
                  </div>
                  <button
                    className={`btn ${calibrating ? "primary" : ""}`}
                    disabled={calibrating || testing || deviceList.length === 0}
                    onClick={() => {
                      setCalibrating(true);
                      setMicReport(null);
                      api
                        .calibrateMic()
                        .then(setMicReport)
                        .catch((e) => notify(errorText(lang, e), true))
                        .finally(() => setCalibrating(false));
                    }}
                  >
                    <Icon name="mic" size={14} />
                    {calibrating ? t("settings.calibRunningShort") : t("settings.calibStart")}
                  </button>
                </div>
                {micReport && (
                  <div className="calib-out">
                    {micReport.clipping && <span className="chip-warn">{t("settings.calibClipping")}</span>}
                    {micReport.noise > 0.08 && <span className="chip-warn">{t("settings.calibNoisy")}</span>}
                    <button
                      className="btn primary tiny"
                      onClick={() => {
                        void save({ micGain: micReport.gain });
                        notify(t("settings.calibApplied", { g: micReport.gain.toFixed(1) }));
                      }}
                    >
                      {t("settings.calibApply", { g: micReport.gain.toFixed(1) })}
                    </button>
                  </div>
                )}
              </div>

              <div className="row">
                <div className="row-label">
                  <b>{t("settings.micTestTitle")}</b>
                  <small>{testing ? t("settings.micTestHint") : t("settings.micPermission")}</small>
                </div>
                <button className={`btn ${testing ? "primary" : ""}`} onClick={toggleTest} disabled={deviceList.length === 0}>
                  <Icon name={testing ? "stop" : "mic"} size={14} />
                  {testing ? t("settings.micStop") : t("settings.micTest")}
                </button>
              </div>

              <div className="row" style={{ paddingBottom: 4 }}>
                <div className="meter" style={{ flex: 1 }}>
                  <i style={{ width: `${Math.max(testing ? 2 : 0, meter)}%` }} />
                </div>
                <span className="range-val">{testing ? `${meter}%` : "—"}</span>
              </div>
            </div>
          )}

          {section === "dictation" && (
            <div className="glass panel">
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
                <button className="btn" onClick={() => api.quickDictate()}>
                  <Icon name="mic" size={14} />
                  {t("settings.quickTest")}
                </button>
              </div>

              <div className="row">
                <div className="row-label">
                  <b>{t("settings.hotkey")}</b>
                  <small>{t("settings.trayHint")}</small>
                </div>
                <HotkeyField
                  value={settings.hotkey}
                  lang={lang}
                  onChange={(spec) => void save({ hotkey: spec })}
                  notify={notify}
                />
              </div>

              <div className="row">
                <div className="row-label">
                  <b>{t("settings.undoHotkey")}</b>
                  <small>{t("settings.undoHotkeyHint")}</small>
                </div>
                <HotkeyField
                  value={settings.undoHotkey}
                  lang={lang}
                  onChange={(spec) => void save({ undoHotkey: spec })}
                  notify={notify}
                />
              </div>

              <div className="row">
                <div className="row-label">
                  <b>{t("settings.dictMode")}</b>
                  <small>{settings.live ? t("settings.liveHoldOff") : t("settings.autoPasteHint")}</small>
                </div>
                <div className="seg">
                  <button
                    className={settings.dictation !== "hold" ? "active" : ""}
                    onClick={() => save({ dictation: "toggle" })}
                  >
                    {t("settings.modeToggle")}
                  </button>
                  <button
                    className={settings.dictation === "hold" ? "active" : ""}
                    onClick={() => save({ dictation: "hold", live: false })}
                  >
                    {t("settings.modeHold")}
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

              <div className="row">
                <div className="row-label">
                  <b>{t("settings.autoStop")}</b>
                  <small>{t("settings.autoStopHint")}</small>
                </div>
                <button
                  className={`switch ${settings.autoStop ? "on" : ""}`}
                  onClick={() => save({ autoStop: !settings.autoStop })}
                  aria-label={t("settings.autoStop")}
                />
              </div>

              <div className="row">
                <div className="row-label">
                  <b>{t("settings.voicePunct")}</b>
                  <small>{t("settings.voicePunctHint")}</small>
                </div>
                <button
                  className={`switch ${settings.voicePunct ? "on" : ""}`}
                  onClick={() => save({ voicePunct: !settings.voicePunct })}
                  aria-label={t("settings.voicePunct")}
                />
              </div>

              <div className="row">
                <div className="row-label">
                  <b>{t("settings.cues")}</b>
                  <small>{t("settings.cuesHint")}</small>
                </div>
                <button
                  className={`switch ${settings.cues ? "on" : ""}`}
                  onClick={() => save({ cues: !settings.cues })}
                  aria-label={t("settings.cues")}
                />
              </div>

              <div className="dict-block">
                <div className="row-label" style={{ marginBottom: 10 }}>
                  <b>{t("settings.dictionary")}</b>
                  <small>{t("settings.dictionaryHint")}</small>
                </div>

                {rules.length === 0 && <p className="dict-empty">{t("settings.dictEmpty")}</p>}

                {rules.map((rule, index) => (
                  <div className="dict-row" key={`rule-${index}`}>
                    <input
                      className="input"
                      dir="auto"
                      placeholder={t("settings.dictFrom")}
                      value={rule.from}
                      onChange={(e) => {
                        const next = [...rules];
                        next[index] = { ...next[index], from: e.target.value };
                        setRules(next);
                      }}
                      onBlur={() => commitRules(rules)}
                    />
                    <span className="dict-arrow">→</span>
                    <input
                      className="input"
                      dir="auto"
                      placeholder={t("settings.dictTo")}
                      value={rule.to}
                      onChange={(e) => {
                        const next = [...rules];
                        next[index] = { ...next[index], to: e.target.value };
                        setRules(next);
                      }}
                      onBlur={() => commitRules(rules)}
                    />
                    <button
                      className="icon-btn"
                      title={t("models.delete")}
                      onClick={() => commitRules(rules.filter((_, i) => i !== index))}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                ))}

                <button
                  className="btn"
                  onClick={() => commitRules([...rules, { from: "", to: "" }])}
                  style={{ marginTop: 10 }}
                >
                  <Icon name="sparkles" size={14} />
                  {t("settings.dictAdd")}
                </button>
              </div>
            </div>
          )}

          {section === "recognition" && (
            <div className="glass panel">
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
                  <b>{t("settings.history")}</b>
                  <small>{t("settings.historyHint")}</small>
                </div>
                <button
                  className={`switch ${settings.history ? "on" : ""}`}
                  onClick={() => save({ history: !settings.history })}
                  aria-label={t("settings.history")}
                />
              </div>

              <div className="row">
                <div className="row-label">
                  <b>{t("settings.historyMax", { n: String(settings.historyMax) })}</b>
                  <small>{t("settings.historyMaxHint")}</small>
                </div>
                <input
                  className="range"
                  type="range"
                  min={50}
                  max={1000}
                  step={50}
                  value={settings.historyMax}
                  onChange={(e) => save({ historyMax: Number(e.target.value) })}
                />
                <span className="range-val">{settings.historyMax}</span>
              </div>

              <div className="row">
                <div className="row-label">
                  <b>{t("settings.modelSection")}</b>
                  <small>{t("settings.modelSectionHint")}</small>
                </div>
                <span className="chip-soft mono">{settings.pack}</span>
              </div>
            </div>
          )}

          {section === "updates" && (
            <div className="glass panel">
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

              {(canInstall || downloading) && (
                <div className="update-card">
                  <div className="update-head">
                    <span className="update-pill">{t("update.whatsNew")}</span>
                    <span className="update-versions">
                      <span className="mono muted">v{info?.version ?? "—"}</span>
                      <Icon name="arrowRight" size={12} />
                      <b>v{updater.version ?? "—"}</b>
                    </span>
                    <span className="spacer" />
                    {updater.date && (
                      <span className="update-date">
                        {t("update.released", { when: relativeTime(lang, Date.parse(updater.date)) })}
                      </span>
                    )}
                    {updater.total > 0 && <span className="update-size">{formatBytes(updater.total)}</span>}
                  </div>

                  {downloading && (
                    <div className="bar" style={{ marginTop: 10 }}>
                      <i style={{ width: `${Math.max(3, Math.round(updater.pct * 100))}%` }} />
                    </div>
                  )}

                  {updater.notes ? (
                    <ReleaseNotes text={updater.notes} lang={lang} />
                  ) : (
                    <p className="relnotes-text">{t("update.noNotes")}</p>
                  )}
                </div>
              )}

              <div className="row" style={{ paddingBlock: 10 }}>
                <div className={`upd-state ${updateState.tone}`}>
                  <i />
                  <span>{updateState.text}</span>
                </div>
                <span className="spacer" />
              </div>

              {updater.status === "error" && updater.error && (
                <div className="notes err" dir="ltr">
                  {updater.error}
                </div>
              )}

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
                  <small>{t("settings.updSource")}</small>
                </div>
              </div>
            </div>
          )}

          {section === "about" && (
            <div className="glass panel">
              <div className="row">
                <div className="row-label">
                  <b>{t("settings.version")}</b>
                  <small>Vox {info?.version ?? "—"}</small>
                </div>
                <span className="chip-soft mono">{info?.version ?? "—"}</span>
              </div>
              <div className="row">
                <div className="row-label">
                  <b>{t("settings.folder")}</b>
                  <small className="mono">{info?.historyDir ?? "—"}</small>
                </div>
                <button
                  className="btn"
                  onClick={() => info && api.openPath(info.historyDir).catch(() => notify(t("error.generic"), true))}
                >
                  <Icon name="folder" size={14} />
                  {t("settings.folder")}
                </button>
              </div>
              <div className="row">
                <div className="row-label">
                  <b>{t("settings.replayTour")}</b>
                  <small>{t("ob.welcome.sub")}</small>
                </div>
                <button className="btn" onClick={() => save({ onboarded: false })}>
                  <Icon name="sparkles" size={14} />
                  {t("settings.replayTour")}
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
          )}
        </div>
      </div>
    </div>
  );
}
