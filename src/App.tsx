import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, type AppInfo, type Catalog, type Settings } from "./bridge";
import { translate, type TKey, type UiLang } from "./i18n";
import { applyTheme, themeById } from "./theme";
import { errorText } from "./errors";
import { formatBytes } from "./time";
import { UPDATE_INTERVAL_MS, useUpdater } from "./updater";
import Background from "./components/Background";
import { Icon, type IconName } from "./components/Icons";
import Dictate from "./components/Dictate";
import Models from "./components/Models";
import History from "./components/History";
import SettingsView, { type Section as SettingsSection } from "./components/SettingsView";
import Onboarding from "./components/Onboarding";
import WindowControls from "./components/WindowControls";

type Tab = "dictate" | "models" | "history" | "settings";

const DEFAULT_SETTINGS: Settings = {
  uiLang: "en",
  theme: "aurora",
  pack: "en-fa",
  lang: "en",
  beam: 4,
  threads: 4,
  micDevice: "",
  micGain: 1,
  keepAudio: true,
  autoUpdate: true,
  hotkey: "Ctrl+Alt+Space",
  undoHotkey: "Ctrl+Alt+KeyZ",
  autoPaste: true,
  onboarded: true,
  dictation: "toggle",
  autoStop: true,
  silenceMs: 900,
  voicePunct: true,
  cues: true,
  dictionary: [],
  history: true,
  historyMax: 500,
  live: true,
  livePause: 650,
  liveIdle: 25,
  liveType: true,
  translate: false,
  translateModel: "whisper-base-q5_1",
};

export default function App() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [tab, setTab] = useState<Tab>("dictate");
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [toast, setToast] = useState<{ id: number; msg: string; error: boolean } | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [ready, setReady] = useState(false);
  const toastTimer = useRef<number | undefined>(undefined);
  const settingsRef = useRef<Settings>(DEFAULT_SETTINGS);
  const { info: updater, check: checkUpdates, install: installUpdate } = useUpdater();

  const uiLang: UiLang = settings.uiLang === "fa" ? "fa" : "en";
  const t = useCallback((key: TKey, vars?: Record<string, string>) => translate(uiLang, key, vars), [uiLang]);

  const notify = useCallback((msg: string, error = false) => {
    const id = Date.now();
    setToast({ id, msg, error });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(
      () => setToast((cur) => (cur && cur.id === id ? null : cur)),
      3800,
    );
  }, []);

  const reloadCatalog = useCallback(async () => {
    try {
      setCatalog(await api.catalog());
    } catch (e) {
      notify(String(e), true);
    }
  }, [notify]);

  // Optimistic: the UI reacts instantly, but a rejected value (e.g. a hotkey
  // Windows already reserved) rolls back and explains itself.
  // Settings are applied instantly and persisted a beat later: a slider drag used
  // to fire dozens of writes, and out-of-order answers could roll the UI back.
  const saveSeq = useRef(0);
  const saveTimer = useRef<number | undefined>(undefined);
  const save = useCallback(
    async (patch: Partial<Settings>) => {
      const next = { ...settingsRef.current, ...patch };
      settingsRef.current = next;
      setSettings(next);
      const seq = ++saveSeq.current;
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        const payload = settingsRef.current;
        api
          .saveSettings(payload)
          .then((saved) => {
            // A newer edit won the race: keep what the user has on screen.
            if (seq !== saveSeq.current) return;
            settingsRef.current = saved;
            setSettings(saved);
          })
          .catch((e) => {
            notify(errorText(uiLang, e), true);
            // The backend kept its own copy; trust it rather than a stale rollback.
            api
              .getSettings()
              .then((current) => {
                settingsRef.current = current;
                setSettings(current);
              })
              .catch(() => undefined);
          });
      }, 220);
    },
    [notify, uiLang],
  );

  useEffect(() => {
    (async () => {
      const [loadedSettings, appInfo] = await Promise.all([api.getSettings(), api.appInfo()]);
      settingsRef.current = loadedSettings;
      setSettings(loadedSettings);
      setInfo(appInfo);
      await reloadCatalog();
      setReady(true);
    })().catch((e) => notify(String(e), true));
  }, [notify, reloadCatalog]);

  // Background update checks: once at startup, then every few hours.
  useEffect(() => {
    if (!ready || !settings.autoUpdate) return;
    void checkUpdates();
    const id = window.setInterval(() => void checkUpdates(), UPDATE_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [ready, settings.autoUpdate, checkUpdates]);

  useEffect(() => {
    document.documentElement.lang = uiLang;
    document.documentElement.dir = uiLang === "fa" ? "rtl" : "ltr";
  }, [uiLang]);

  useEffect(() => {
    applyTheme(settings.theme);
  }, [settings.theme]);

  // A new version arriving should always re-show the banner.
  useEffect(() => {
    if (updater.status === "available") setDismissed(false);
  }, [updater.status, updater.version]);

  const manualCheck = useCallback(async () => {
    const result = await checkUpdates();
    if (result.error) notify(result.error, true);
    else if (!result.found) notify(t("settings.upToDate"));
    else notify(t("update.available", { v: result.version ?? "" }));
  }, [checkUpdates, notify, t]);

  const installNow = useCallback(async () => {
    const error = await installUpdate();
    if (error) notify(`${t("update.failed")} — ${error}`, true);
  }, [installUpdate, notify, t]);

  const navItems: { id: Tab; icon: IconName; label: string }[] = [
    { id: "dictate", icon: "mic", label: t("tab.dictate") },
    { id: "models", icon: "layers", label: t("tab.models") },
    { id: "history", icon: "clock", label: t("tab.history") },
    { id: "settings", icon: "sliders", label: t("tab.settings") },
  ];

  const busyDownload = updater.status === "downloading" || updater.status === "installing";
  const showBanner = !dismissed && (updater.status === "available" || busyDownload);

  return (
    <>
      <Background motif={themeById(settings.theme).motif} />
      {ready && !settings.onboarded ? (
        <Onboarding
          lang={uiLang}
          settings={settings}
          catalog={catalog}
          save={save}
          reload={reloadCatalog}
          notify={notify}
          onDone={() => setTab("dictate")}
        />
      ) : (
      <div className="app">
        <header
          className="header"
          data-tauri-drag-region
          onDoubleClick={(event) => {
            if ((event.target as HTMLElement).closest("button")) return;
            void getCurrentWindow().toggleMaximize();
          }}
        >
          <div className="brand">
            <div className="brand-mark">
              <Icon name="vox" size={20} />
            </div>
            <div className="brand-text">
              <span className="brand-name">VOX</span>
              <span className="brand-sub">{t("tagline")}</span>
            </div>
          </div>

          <nav className="nav">
            {navItems.map((item) => (
              <button
                key={item.id}
                className={tab === item.id ? "active" : ""}
                onClick={() => setTab(item.id)}
                title={item.label}
              >
                <Icon name={item.icon} size={15} />
                {item.label}
              </button>
            ))}
          </nav>

          {updater.version && (updater.status === "available" || busyDownload) && (
            <button
              className="header-tag"
              onClick={() => {
                setDismissed(false);
                setSettingsSection("updates");
                setTab("settings");
              }}
              title={t("update.available", { v: updater.version })}
            >
              <span className="dot" />v{updater.version}
            </button>
          )}
          <WindowControls lang={uiLang} />
        </header>

        <main className="content">
          {showBanner && (
            <div className="banner-wrap">
              <div className="banner">
                <Icon name={busyDownload ? "download" : "arrowDown"} size={18} />
                <div className="grow">
                  {updater.status === "installing"
                    ? t("settings.updInstalling")
                    : updater.status === "downloading"
                      ? t("settings.updDownloading", {
                          pct: String(Math.round(updater.pct * 100)),
                          size: formatBytes(updater.downloaded),
                        })
                      : t("update.available", { v: updater.version ?? "" })}
                  {busyDownload && (
                    <div className="bar" style={{ marginTop: 8 }}>
                      <i style={{ width: `${Math.max(3, Math.round(updater.pct * 100))}%` }} />
                    </div>
                  )}
                </div>
                {!busyDownload && (
                  <>
                    <button className="btn primary" onClick={installNow}>
                      <Icon name="download" size={15} />
                      {t("update.install")}
                    </button>
                    <button
                      className="btn ghost"
                      onClick={() => {
                        setDismissed(true);
                        setSettingsSection("updates");
                        setTab("settings");
                      }}
                    >
                      {t("update.whatsNew")}
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {tab === "dictate" && (
            <Dictate
              lang={uiLang}
              settings={settings}
              catalog={catalog}
              save={save}
              onGoModels={() => setTab("models")}
              notify={notify}
            />
          )}
          {tab === "models" && (
            <Models
              lang={uiLang}
              settings={settings}
              catalog={catalog}
              reload={reloadCatalog}
              save={save}
              notify={notify}
            />
          )}
          {tab === "history" && (
            <History lang={uiLang} settings={settings} info={info} notify={notify} />
          )}
          {tab === "settings" && (
            <SettingsView
              lang={uiLang}
              settings={settings}
              info={info}
              updater={updater}
              save={save}
              onCheckUpdate={manualCheck}
              onInstallUpdate={installNow}
              notify={notify}
              initialSection={settingsSection}
            />
          )}
        </main>

        {toast && (
          <div className={`toast ${toast.error ? "error" : ""}`}>
            <Icon name={toast.error ? "alert" : "check"} size={16} />
            {toast.msg}
          </div>
        )}
      </div>
      )}
    </>
  );
}
