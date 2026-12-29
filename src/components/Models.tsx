import { useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type Catalog, type DownloadEvent, type Settings } from "../bridge";
import { LANG_NAMES, PACK_LABELS, translate, type TKey, type UiLang } from "../i18n";
import { errorText } from "../errors";
import { Icon } from "./Icons";

type Props = {
  lang: UiLang;
  settings: Settings;
  catalog: Catalog | null;
  reload: () => Promise<void>;
  save: (patch: Partial<Settings>) => Promise<void>;
  notify: (msg: string, error?: boolean) => void;
};

type Job = { pct: number; phase: "download" | "extract" | "error" };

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
          if (p.error) next[p.id] = { pct: 0, phase: "error" };
          else next[p.id] = { pct: 1, phase: "extract" };
        } else {
          next[p.id] = {
            pct: p.total > 0 ? Math.min(0.98, p.downloaded / p.total) : 0,
            phase: p.phase === "extract" ? "extract" : "download",
          };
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
          const hay = `${p.id} ${label?.title ?? ""} ${label?.native ?? ""} ${p.langs
            .map((l) => `${l} ${LANG_NAMES[l] ?? ""}`)
            .join(" ")}`.toLowerCase();
          return hay.includes(q);
        })
      : list;
    return [...filtered].sort((a, b) => {
      if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
      if (a.installed !== b.installed) return a.installed ? -1 : 1;
      return a.id.localeCompare(b.id);
    });
  }, [catalog, query]);

  const clearJob = (id: string) =>
    setJobs((j) => {
      const next = { ...j };
      delete next[id];
      return next;
    });

  const download = async (id: string) => {
    setJobs((j) => ({ ...j, [id]: { pct: 0, phase: "download" } }));
    try {
      await api.downloadPack(id);
      await reload();
    } catch (e) {
      notify(errorText(lang, e), true);
    } finally {
      clearJob(id);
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
      clearJob("core");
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

  const activate = (id: string, langs: string[]) => {
    const preferred = id === "en-fa" ? "en" : (langs[0] ?? "en");
    const next = langs.includes(settings.lang) ? settings.lang : preferred;
    save({ pack: id, lang: next });
    notify(`${t("models.active")}: ${PACK_LABELS[id]?.title ?? id}`);
  };

  const vad = catalog?.components.vad ?? false;
  const para = catalog?.components.para ?? false;
  const core = jobs.core;

  return (
    <div className="page">
      <div>
        <h1 className="title">{t("models.title")}</h1>
        <p className="sub">{t("models.subtitle")}</p>
      </div>

      <div className="glass" style={{ padding: "16px 18px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
          <span className="label">
            <Icon name="cpu" size={13} />
            {t("models.components")}
          </span>
          <span className="spacer" />
          <button className="btn" onClick={downloadCore} disabled={Boolean(core)}>
            <Icon name="download" size={14} />
            {core ? `${Math.round(core.pct * 100)}%` : t("models.fetchComponents")}
          </button>
        </div>

        {core && (
          <div className="bar" style={{ marginBottom: 6 }}>
            <i style={{ width: `${Math.max(3, Math.round(core.pct * 100))}%` }} />
          </div>
        )}

        <div className="core-list">
          <div className="core-row">
            <div className="core-icon">
              <Icon name="wave" size={17} />
            </div>
            <div>
              <div className="core-name">{t("models.vad")}</div>
              <div className="core-hint">silero_vad.onnx · 1.9 MB</div>
            </div>
            <span className="spacer" />
            <span className={`badge ${vad ? "ok" : "warn"}`}>
              <Icon name={vad ? "check" : "alert"} size={11} />
              {vad ? t("models.present") : t("models.absent")}
            </span>
          </div>
          <div className="core-row">
            <div className="core-icon">
              <Icon name="file" size={17} />
            </div>
            <div>
              <div className="core-name">{t("models.para")}</div>
              <div className="core-hint">tinypar.tpar · 0.7 MB</div>
            </div>
            <span className="spacer" />
            <span className={`badge ${para ? "ok" : "plain"}`}>
              <Icon name={para ? "check" : "info"} size={11} />
              {para ? t("models.present") : t("models.absent")}
            </span>
          </div>
        </div>
      </div>

      <div className="search-wrap">
        <Icon name="globe" size={15} />
        <input
          className="search"
          placeholder={t("models.search")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {!catalog ? (
        <div className="grid-packs">
          {Array.from({ length: 6 }).map((_, i) => (
            <div className="skeleton" key={i} />
          ))}
        </div>
      ) : (
        <div className="grid-packs">
          {packs.map((pack, index) => {
            const label = PACK_LABELS[pack.id];
            const job = jobs[pack.id];
            const isActive = settings.pack === pack.id;
            return (
              <div
                key={pack.id}
                className={`pack ${isActive ? "is-active" : ""} ${pack.recommended ? "recommended" : ""}`}
                style={{ animationDelay: `${Math.min(index, 14) * 22}ms` }}
              >
                <div className="pack-top">
                  <div style={{ minWidth: 0 }}>
                    <div className="pack-title">{label?.title ?? pack.id}</div>
                    <div className="pack-native">
                      {label?.native ?? pack.langs.map((l) => LANG_NAMES[l] ?? l).join(" · ")}
                    </div>
                  </div>
                  <span className="spacer" />
                  {pack.recommended && (
                    <span className="badge accent">
                      <Icon name="sparkles" size={11} />
                      {t("models.recommended")}
                    </span>
                  )}
                  {isActive && pack.installed && (
                    <span className="badge ok">
                      <Icon name="check" size={11} />
                      {t("models.active")}
                    </span>
                  )}
                </div>

                <div className="lang-tags">
                  {pack.langs.slice(0, 5).map((code) => (
                    <span className="lang-tag" key={code}>
                      {code}
                    </span>
                  ))}
                </div>

                {job && job.phase !== "error" && (
                  <div className="bar">
                    <i style={{ width: `${Math.max(3, Math.round(job.pct * 100))}%` }} />
                  </div>
                )}

                <div className="pack-foot">
                  <span className="pack-size">{pack.installed ? t("models.installed") : fmtSize(pack.bytes)}</span>
                  <span className="spacer" />
                  {pack.installed ? (
                    <>
                      {!isActive && (
                        <button className="btn" onClick={() => activate(pack.id, pack.langs)}>
                          <Icon name="check" size={13} />
                          {t("models.use")}
                        </button>
                      )}
                      <button className="btn ghost" onClick={() => remove(pack.id)} disabled={Boolean(job)} title={t("models.delete")}>
                        <Icon name="trash" size={13} />
                      </button>
                    </>
                  ) : (
                    <button className="btn primary" onClick={() => download(pack.id)} disabled={Boolean(job)}>
                      <Icon name="download" size={13} />
                      {job ? `${Math.round(job.pct * 100)}%` : t("models.download")}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {catalog && packs.length === 0 && (
        <div className="glass" style={{ padding: 22, color: "var(--muted)", fontSize: 13 }}>
          {t("models.empty")}
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <span className="mono">{catalog?.modelsDir}</span>
        <span className="spacer" />
        <span className="pack-size">{t("models.licence")}</span>
        <button className="btn ghost" onClick={() => catalog && api.openPath(catalog.modelsDir)}>
          <Icon name="folder" size={14} />
          {t("models.folder")}
        </button>
      </div>
    </div>
  );
}
