import { useCallback, useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type Catalog, type DownloadEvent, type Inputs, type Settings } from "../bridge";
import { PACK_LABELS, translate, type TKey, type UiLang } from "../i18n";
import { errorText } from "../errors";
import { formatBytes } from "../time";
import { Icon } from "./Icons";
import HotkeyField from "./HotkeyField";
import WindowControls from "./WindowControls";

type Props = {
  lang: UiLang;
  settings: Settings;
  catalog: Catalog | null;
  save: (patch: Partial<Settings>) => Promise<void>;
  reload: () => Promise<void>;
  notify: (msg: string, error?: boolean) => void;
  onDone: () => void;
};

const STEPS = ["welcome", "mic", "model", "keys", "ready"] as const;

type Job = { pct: number; phase: "download" | "extract" | "error" };

/// Which language of a pack to dictate in.
///
/// The old rule took the first code in the pack id, so a Persian speaker who
/// picked `en-fa` ended up dictating English. Prefer the interface language when
/// the pack supports it, otherwise fall back to the pack's first language.
function pickLang(packId: string, uiLang: string, langs?: string[]): string {
  const available = langs ?? packId.split("-");
  const clean = available.filter((code) => code.length === 2 || code === "yue");
  if (clean.includes(uiLang)) return uiLang;
  return clean[0] ?? "en";
}

export default function Onboarding({ lang, settings, catalog, save, reload, notify, onDone }: Props) {
  const [step, setStep] = useState(0);
  const [devices, setDevices] = useState<Inputs | null>(null);
  const [level, setLevel] = useState(0);
  const [jobs, setJobs] = useState<Record<string, Job>>({});
  const [autostart, setAutostart] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const t = (key: TKey, vars?: Record<string, string>) => translate(lang, key, vars);

  const packs = useMemo(() => {
    const list = catalog?.packs ?? [];
    return [...list]
      .sort((a, b) => Number(b.recommended) - Number(a.recommended) || Number(b.installed) - Number(a.installed))
      .slice(0, 4);
  }, [catalog]);

  useEffect(() => {
    api
      .listInputs()
      .then(setDevices)
      .catch(() => setDevices({ devices: [], default: null }));
    api.autostartEnabled().then(setAutostart).catch(() => undefined);
  }, []);

  useEffect(() => {
    let un: (() => void) | undefined;
    listen<DownloadEvent>("vox://download", (event) => {
      const payload = event.payload;
      setJobs((prev) => {
        const next = { ...prev };
        if (payload.done) {
          next[payload.id] = { pct: 1, phase: payload.error ? "error" : "extract" };
        } else {
          next[payload.id] = {
            pct: payload.total > 0 ? Math.min(0.98, payload.downloaded / payload.total) : 0,
            phase: payload.phase === "extract" ? "extract" : "download",
          };
        }
        return next;
      });
      if (payload.done && !payload.error) void reload();
    })
      .then((fn) => (un = fn))
      .catch(() => undefined);
    return () => un?.();
  }, [reload]);

  // Live microphone preview, only while that step is on screen.
  useEffect(() => {
    if (STEPS[step] !== "mic") return;
    let alive = true;
    api.startMonitor(settings.micDevice, settings.micGain).catch(() => undefined);
    const id = window.setInterval(() => {
      api
        .monitorLevel()
        .then((value) => alive && setLevel(Number.isFinite(value) ? value : 0))
        .catch(() => undefined);
    }, 80);
    return () => {
      alive = false;
      window.clearInterval(id);
      void api.stopMonitor().catch(() => undefined);
    };
  }, [step, settings.micDevice, settings.micGain]);

  const download = useCallback(
    async (id: string) => {
      setJobs((prev) => ({ ...prev, [id]: { pct: 0, phase: "download" } }));
      try {
        await api.downloadPack(id);
        await save({ pack: id, lang: pickLang(id, settings.uiLang) });
        await reload();
      } catch (e) {
        notify(errorText(lang, e), true);
        setJobs((prev) => ({ ...prev, [id]: { pct: 0, phase: "error" } }));
      }
    },
    [lang, notify, reload, save],
  );

  const toggleAutostart = async () => {
    const next = !autostart;
    try {
      await api.setAutostart(next);
      setAutostart(next);
    } catch (e) {
      notify(errorText(lang, e), true);
    }
  };

  const finish = useCallback(
    async (completed: boolean) => {
      setFinishing(true);
      await save({ onboarded: true });
      if (completed) onDone();
      else onDone();
    },
    [onDone, save],
  );

  const selectedPack = packs.find((pack) => pack.id === settings.pack);
  const micName = settings.micDevice || devices?.default || t("settings.micDefault");
  const meter = Math.round(Math.min(1, level * 2.4) * 100);

  return (
    <div className="onboard">
      <div className="onboard-top" data-tauri-drag-region>
        <span className="onboard-brand">
          <span className="brand-mark small">
            <Icon name="vox" size={15} />
          </span>
          VOX
        </span>
        <WindowControls lang={lang} />
      </div>

      <div className="onboard-card">
        <div className="onboard-progress">
          <i style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} />
        </div>

        <div className="onboard-body" key={STEPS[step]}>
          {STEPS[step] === "welcome" && (
            <div className="onboard-step">
              <div className="onboard-hero">
                <span className="hero-mark">
                  <Icon name="vox" size={30} />
                </span>
              </div>
              <h1>{t("ob.welcome.title")}</h1>
              <p>{t("ob.welcome.sub")}</p>
              <div className="ob-langs">
                {(["en", "fa"] as const).map((code) => (
                  <button
                    key={code}
                    className={`ob-lang ${lang === code ? "active" : ""}`}
                    onClick={() => save({ uiLang: code })}
                  >
                    <b>{code === "en" ? "English" : "فارسی"}</b>
                    <small>{code === "en" ? "Continue in English" : "به فارسی ادامه بده"}</small>
                    {lang === code && (
                      <span className="check">
                        <Icon name="check" size={14} />
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {STEPS[step] === "mic" && (
            <div className="onboard-step">
              <h1>{t("ob.mic.title")}</h1>
              <p>{t("ob.mic.sub")}</p>
              <div className="ob-field">
                <label>{t("settings.micDevice")}</label>
                <select
                  className="select"
                  value={settings.micDevice}
                  onChange={(e) => save({ micDevice: e.target.value })}
                >
                  <option value="">{t("settings.micDefault")}</option>
                  {(devices?.devices ?? []).map((device) => (
                    <option key={device} value={device}>
                      {device}
                    </option>
                  ))}
                </select>
              </div>
              <div className="ob-meter">
                <div className="meter" style={{ flex: 1 }}>
                  <i style={{ width: `${Math.max(2, meter)}%` }} />
                </div>
                <span className="range-val">{meter}%</span>
              </div>
              <p className="ob-hint">{t("settings.micPermission")}</p>
            </div>
          )}

          {STEPS[step] === "model" && (
            <div className="onboard-step">
              <h1>{t("ob.model.title")}</h1>
              <p>{t("ob.model.sub")}</p>
              <div className="ob-packs">
                {packs.map((pack) => {
                  const job = jobs[pack.id];
                  const installed = pack.installed;
                  const label = PACK_LABELS[pack.id];
                  return (
                    <button
                      key={pack.id}
                      className={`ob-pack ${settings.pack === pack.id ? "active" : ""}`}
                      onClick={() =>
                        !job &&
                        (installed
                          ? save({ pack: pack.id, lang: pickLang(pack.id, settings.uiLang, pack.langs) })
                          : void download(pack.id))
                      }
                    >
                      <span className="ob-pack-main">
                        <b>{label?.title ?? pack.id}</b>
                        <small>{label?.native ?? pack.langs.join(" · ")}</small>
                      </span>
                      <span className="ob-pack-side">
                        {job ? (
                          <span className="ob-pack-job">
                            <i style={{ width: `${Math.max(4, Math.round(job.pct * 100))}%` }} />
                          </span>
                        ) : installed ? (
                          <Icon name={settings.pack === pack.id ? "check" : "layers"} size={16} />
                        ) : (
                          <span className="ob-pack-size">{formatBytes(pack.bytes)}</span>
                        )}
                      </span>
                      {pack.recommended && !installed && !job && <span className="pill-tag">{t("ob.model.recommended")}</span>}
                    </button>
                  );
                })}
              </div>
              <p className="ob-hint">{t("ob.model.later")}</p>
            </div>
          )}

          {STEPS[step] === "keys" && (
            <div className="onboard-step">
              <h1>{t("ob.keys.title")}</h1>
              <p>{t("ob.keys.sub")}</p>
              <div className="ob-field row-between">
                <label>{t("settings.hotkey")}</label>
                <HotkeyField
                  value={settings.hotkey}
                  lang={lang}
                  onChange={(spec) => void save({ hotkey: spec })}
                  notify={notify}
                />
              </div>
              <div className="ob-field row-between">
                <div className="ob-field-label">
                  <b>{t("settings.launch")}</b>
                  <small>{t("settings.launchHint")}</small>
                </div>
                <button
                  className={`switch ${autostart ? "on" : ""}`}
                  onClick={toggleAutostart}
                  aria-label={t("settings.launch")}
                />
              </div>
            </div>
          )}

          {STEPS[step] === "ready" && (
            <div className="onboard-step">
              <div className="onboard-hero done">
                <span className="hero-mark">
                  <Icon name="check" size={28} />
                </span>
              </div>
              <h1>{t("ob.ready.title")}</h1>
              <p>{t("ob.ready.sub")}</p>
              <ul className="ob-summary">
                <li>
                  <Icon name="globe" size={14} />
                  {lang === "fa" ? "فارسی" : "English"}
                </li>
                <li>
                  <Icon name="mic" size={14} />
                  {micName}
                </li>
                <li>
                  <Icon name="layers" size={14} />
                  {PACK_LABELS[settings.pack]?.title ?? selectedPack?.id ?? settings.pack}
                </li>
                <li>
                  <Icon name="wave" size={14} />
                  {settings.hotkey || "—"}
                </li>
              </ul>
            </div>
          )}
        </div>

        <div className="onboard-foot">
          <button className="btn ghost" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0}>
            {t("ob.back")}
          </button>
          <div className="ob-dots">
            {STEPS.map((id, index) => (
              <i key={id} className={index === step ? "on" : index < step ? "done" : ""} />
            ))}
          </div>
          <div className="ob-actions">
            {step < STEPS.length - 1 && (
              <button className="btn ghost" onClick={() => void finish(false)} disabled={finishing}>
                {t("ob.skip")}
              </button>
            )}
            {step < STEPS.length - 1 ? (
              <button className="btn primary" onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}>
                {t("ob.next")}
                <Icon name="arrowDown" size={14} />
              </button>
            ) : (
              <button className="btn primary" onClick={() => void finish(true)} disabled={finishing}>
                {t("ob.start")}
                <Icon name="check" size={14} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
