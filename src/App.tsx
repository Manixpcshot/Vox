import { useCallback, useEffect, useRef, useState } from "react";
import { check, type DownloadEvent as UpdateEvent, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { api, type AppInfo, type Catalog, type Settings } from "./bridge";
import { translate, type TKey, type UiLang } from "./i18n";
import Dictate from "./components/Dictate";
import Models from "./components/Models";
import SettingsView from "./components/SettingsView";

type Tab = "dictate" | "models" | "settings";

const DEFAULT_SETTINGS: Settings = {
  uiLang: "en",
  pack: "en-fa",
  lang: "en",
  beam: 4,
  threads: 4,
  keepAudio: true,
  autoUpdate: true,
};

export default function App() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [tab, setTab] = useState<Tab>("dictate");
  const [toast, setToast] = useState<{ id: number; msg: string; error: boolean } | null>(null);
  const [update, setUpdate] = useState<Update | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [progress, setProgress] = useState<{ pct: number; label: string } | null>(null);
  const [ready, setReady] = useState(false);
  const toastTimer = useRef<number | undefined>(undefined);

  const uiLang: UiLang = settings.uiLang === "fa" ? "fa" : "en";
  const t = useCallback(
    (key: TKey, vars?: Record<string, string>) => translate(uiLang, key, vars),
    [uiLang],
  );

  const notify = useCallback((msg: string, error = false) => {
    const id = Date.now();
    setToast({ id, msg, error });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast((cur) => (cur && cur.id === id ? null : cur)), 3600);
  }, []);

  const reloadCatalog = useCallback(async () => {
    try {
      setCatalog(await api.catalog());
    } catch (e) {
      notify(String(e), true);
    }
  }, [notify]);

  const save = useCallback(async (patch: Partial<Settings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      api.saveSettings(next).catch(() => undefined);
      return next;
    });
  }, []);

  const runUpdateCheck = useCallback(
    async (manual: boolean) => {
      try {
        const found = await check({ timeout: 20000 });
        if (found) {
          setUpdate(found);
          setDismissed(false);
        } else if (manual) {
          notify(translate(uiLang, "settings.upToDate"));
        }
      } catch (e) {
        if (manual) notify(String(e), true);
      }
    },
    [notify, uiLang],
  );

  useEffect(() => {
    (async () => {
      const [loadedSettings, appInfo] = await Promise.all([api.getSettings(), api.appInfo()]);
      setSettings(loadedSettings);
      setInfo(appInfo);
      await reloadCatalog();
      setReady(true);
    })().catch((e) => notify(String(e), true));
  }, [notify, reloadCatalog]);

  useEffect(() => {
    if (!ready || !settings.autoUpdate) return;
    void runUpdateCheck(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  useEffect(() => {
    document.documentElement.lang = uiLang;
    document.documentElement.dir = uiLang === "fa" ? "rtl" : "ltr";
  }, [uiLang]);

  const installUpdate = useCallback(async () => {
    if (!update) return;
    setProgress({ pct: 0, label: translate(uiLang, "update.downloading") });
    try {
      let total = 0;
      let received = 0;
      await update.downloadAndInstall((event: UpdateEvent) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? 0;
        } else if (event.event === "Progress") {
          received += event.data.chunkLength;
          setProgress({
            pct: total > 0 ? Math.min(1, received / total) : 0,
            label: translate(uiLang, "update.downloading"),
          });
        } else if (event.event === "Finished") {
          setProgress({ pct: 1, label: translate(uiLang, "update.installing") });
        }
      });
      await relaunch();
    } catch (e) {
      setProgress(null);
      notify(`${translate(uiLang, "update.failed")} — ${e}`, true);
    }
  }, [update, uiLang, notify]);

  const navItems: { id: Tab; label: string }[] = [
    { id: "dictate", label: t("tab.dictate") },
    { id: "models", label: t("tab.models") },
    { id: "settings", label: t("tab.settings") },
  ];

  return (
    <div className="app">
      <header className="header">
        <div className="brand">
          <div className="brand-mark">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0b0b14" strokeWidth="2.4" strokeLinecap="round">
              <path d="M4 12h2M9 7v10M14 4v16M19 9v6" />
            </svg>
          </div>
          <div className="brand-text">
            <span className="brand-name">VOX</span>
            <span className="brand-sub">{t("tagline")}</span>
          </div>
        </div>

        <nav className="nav">
          {navItems.map((item) => (
            <button key={item.id} className={tab === item.id ? "active" : ""} onClick={() => setTab(item.id)}>
              {item.label}
            </button>
          ))}
        </nav>

        {update && !progress && (
          <button className="pill-btn" onClick={() => setDismissed(false)}>
            v{update.version}
          </button>
        )}
      </header>

      <main className="content">
        <div className="wrap" style={{ gap: 12, paddingBottom: 8 }}>
          {update && !dismissed && (
            <div className="update-banner">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M12 3v12m0 0 4-4m-4 4-4-4M5 21h14" />
              </svg>
              <span className="grow">
                {progress ? progress.label : t("update.available", { v: update.version })}
                {progress && (
                  <div className="progress" style={{ marginTop: 7 }}>
                    <div style={{ width: `${Math.round(progress.pct * 100)}%` }} />
                  </div>
                )}
              </span>
              {!progress && (
                <>
                  <button className="btn primary" onClick={installUpdate}>
                    {t("update.install")}
                  </button>
                  <button className="btn" onClick={() => setDismissed(true)}>
                    {t("update.later")}
                  </button>
                </>
              )}
            </div>
          )}
        </div>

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
        {tab === "settings" && (
          <SettingsView
            lang={uiLang}
            settings={settings}
            info={info}
            save={save}
            onCheckUpdate={() => runUpdateCheck(true)}
            notify={notify}
          />
        )}
      </main>

      {toast && <div className={`toast ${toast.error ? "error" : ""}`}>{toast.msg}</div>}
    </div>
  );
}
