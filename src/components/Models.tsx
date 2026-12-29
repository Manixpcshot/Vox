import { useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type Catalog, type DownloadEvent, type Settings } from "../bridge";
import { LANG_NAMES, PACK_LABELS, translate, type TKey, type UiLang } from "../i18n";
import { errorText } from "../errors";

type Props = {
  lang: UiLang;
  settings: Settings;
  catalog: Catalog | null;
  reload: () => Promise<void>;
  save: (patch: Partial<Settings>) => Promise<void>;
  notify: (msg: string, error?: boolean) => void;
};

type Job = { pct: number; phase: "download" | "extract" };

const fmtSize = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

export default function Models({ lang, settings, catalog, reload, save, notify }: Props) {
  const [query, setQuery] = useState("");
  const [jobs, setJobs] = useState<Record<string, Job>>({});
  const t = (key: TKey, vars?: Record<string, string>) => translate(lang, key, vars);

  useEffect(() => {
    let un: (() => void) | undefined;
    listen<DownloadEvent>("vox://download", (event) => {
      const p = event.payload;
      setJobs((prev) => {
        const next = { ...prev };
        if (p.done) {
          if (p.error) delete next[p.id];
          else next[p.id] = { pct: 1, phase: "extract" };
        } else {
          next[p.id] = { pct: p.total > 0 ? Math.min(0.98, p.downloaded / p.total) : 0, phase: p.phase === "extract" ? "extract" : "download" };
        }
        return next;
      });
    })
      .then((f) => (un = f))
      .catch(() => undefined);
    return () => un?.();
  }, []);

  const packs = useMemo(() => {
    const list = catalog?.packs ?? [];
    const q = query.trim().toLowerCase();
    const filtered = q
      ? list.filter((p) => {
          const label = PACK_LABELS[p.id];
          const hay = `${p.id} ${label?.title ?? ""} ${label?.native ?? ""} ${p.langs.map((l) => `${l} ${LANG_NAMES[l] ?? ""}`).join(" ")}`.toLowerCase();
          return hay.includes(q);
        })
      : list;
    return [...filtered].sort((a, b) => {
      if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
      if (a.installed !== b.installed) return a.installed ? -1 : 1;
      return a.id.localeCompare(b.id);
    });
  }, [catalog, query]);

  const download = async (id: string) => {
    setJobs((j) => ({ ...j, [id]: { pct: 0, phase: "download" } }));
    try {
      await api.downloadPack(id);
      await reload();
    } catch (e) {
      notify(errorText(lang, e), true);
    } finally {
      setJobs((j) => {
        const next = { ...j };
        delete next[id];
        return next;
      });
    }
  };

  const downloadCore = async () => {
    setJobs((j) => ({ ...j, core: { pct: 0, phase: "download" } }));
    try {
      await api.downloadComponents();
      await reload();
    } catch (e) {
      notify(errorText(lang, e), true);
    } finally {
      setJobs((j) => {
        const next = { ...j };
        delete next.core;
        return next;
      });
    }
  };

  const remove = async (id: string) => {
    try {
      await api.deletePack(id);
      await reload();
    } catch (e) {
      notify(errorText(lang, e), true);
    }
  };

  const use = (id: string, langs: string[]) => {
    const preferred = id === "en-fa" ? "en" : (langs[0] ?? "en");
    const next = langs.includes(settings.lang) ? settings.lang : preferred;
    save({ pack: id, lang: next });
    notify(`${t("models.active")}: ${PACK_LABELS[id]?.title ?? id}`);
  };

  const vad = catalog?.components.vad ?? false;
  const para = catalog?.components.para ?? false;
  const core = jobs.core;

  return (
    <div className="wrap">
      <div>
        <h1 className="page-title">{t("models.title")}</h1>
        <p className="page-sub">{t("models.subtitle")}</p>
      </div>

      <div className="card">
        <div style={{ display: "flex", alignItems: "center", marginBottom: 6 }}>
          <b style={{ fontSize: 13, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--muted)" }}>
            {t("models.components")}
          </b>
          <button className="btn" style={{ marginInlineStart: "auto" }} onClick={downloadCore} disabled={Boolean(core)}>
            {core ? `${t("models.downloading")} ${Math.round(core.pct * 100)}%` : t("models.fetchComponents")}
          </button>
        </div>

        <div className="comp-row">
          <span className={`badge ${vad ? "ok" : "missing"}`}>{vad ? t("models.present") : t("models.absent")}</span>
          <span className="comp-name">{t("models.vad")}</span>
          <span className="comp-hint" style={{ marginInlineStart: "auto" }}>
            silero_vad.onnx · 1.9 MB
          </span>
        </div>
        <div className="comp-row">
          <span className={`badge ${para ? "ok" : "missing"}`}>{para ? t("models.present") : t("models.absent")}</span>
          <span className="comp-name">{t("models.para")}</span>
          <span className="comp-hint" style={{ marginInlineStart: "auto" }}>
            tinypar.tpar · 0.7 MB
          </span>
        </div>
      </div>

      <input
        className="search"
        placeholder={t("models.search")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />

      <div className="pack-grid">
        {packs.map((pack) => {
          const label = PACK_LABELS[pack.id];
          const job = jobs[pack.id];
          const isActive = settings.pack === pack.id;
          return (
            <div key={pack.id} className={`pack ${isActive ? "active" : ""} ${pack.recommended ? "recommended" : ""}`}>
              <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
                <div style={{ flex: 1 }}>
                  <div className="pack-title">{label?.title ?? pack.id}</div>
                  <div className="pack-native">
                    {label?.native ?? pack.langs.map((l) => LANG_NAMES[l] ?? l).join(" · ")}
                  </div>
                </div>
                {pack.recommended && <span className="badge accent">{t("models.recommended")}</span>}
                {isActive && pack.installed && <span className="badge ok">{t("models.active")}</span>}
              </div>

              {job && (
                <div className="progress">
                  <div style={{ width: `${Math.max(3, Math.round(job.pct * 100))}%` }} />
                </div>
              )}

              <div className="pack-foot">
                <span className="pack-size">{pack.installed ? t("models.installed") : fmtSize(pack.bytes)}</span>
                <span className="grow" />
                {pack.installed ? (
                  <>
                    {!isActive && (
                      <button className="btn" onClick={() => use(pack.id, pack.langs)}>
                        {t("models.use")}
                      </button>
                    )}
                    <button className="btn" onClick={() => remove(pack.id)} disabled={Boolean(job)}>
                      {t("models.delete")}
                    </button>
                  </>
                ) : (
                  <button className="btn primary" onClick={() => download(pack.id)} disabled={Boolean(job)}>
                    {job ? `${Math.round(job.pct * 100)}%` : t("models.download")}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {packs.length === 0 && <div className="card page-sub">{t("models.empty")}</div>}

      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <span className="mono">{catalog?.modelsDir}</span>
        <span className="grow" style={{ flex: 1 }} />
        <span className="pack-size">{t("models.licence")}</span>
        <button className="ghost" onClick={() => catalog && api.openPath(catalog.modelsDir)}>
          {t("models.folder")}
        </button>
      </div>
    </div>
  );
}
