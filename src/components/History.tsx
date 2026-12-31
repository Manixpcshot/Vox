import { useCallback, useEffect, useMemo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { api, type AppInfo, type HistoryEntry, type Settings } from "../bridge";
import { translate, type TKey, type UiLang } from "../i18n";
import { errorText } from "../errors";
import { formatBytes, relativeTime } from "../time";
import { Icon } from "./Icons";

type Props = {
  lang: UiLang;
  settings: Settings;
  info: AppInfo | null;
  notify: (msg: string, error?: boolean) => void;
};

function clock(seconds: number) {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${(whole % 60).toString().padStart(2, "0")}`;
}

export default function History({ lang, settings, info, notify }: Props) {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [playing, setPlaying] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [replaying, setReplaying] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const t = (key: TKey, vars?: Record<string, string>) => translate(lang, key, vars);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setEntries(await api.historyList());
    } catch (e) {
      notify(errorText(lang, e), true);
    } finally {
      setLoading(false);
    }
  }, [lang, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return entries;
    return entries.filter(
      (entry) =>
        entry.text.toLowerCase().includes(needle) ||
        entry.lang.toLowerCase().includes(needle) ||
        entry.source.toLowerCase().includes(needle),
    );
  }, [entries, query]);

  const totalSize = useMemo(() => entries.reduce((sum, entry) => sum + entry.size, 0), [entries]);
  const audioCount = useMemo(() => entries.filter((entry) => entry.hasAudio).length, [entries]);

  const remove = async (entry: HistoryEntry) => {
    try {
      await api.historyDelete(entry.id);
      setEntries((prev) => prev.filter((item) => item.id !== entry.id));
      if (playing === entry.id) setPlaying(null);
      notify(t("history.deleted"));
    } catch (e) {
      notify(errorText(lang, e), true);
    }
  };

  const clearAll = async () => {
    try {
      const removed = await api.historyClear();
      setEntries([]);
      setConfirmClear(false);
      setPlaying(null);
      notify(t("history.cleared", { n: String(removed) }));
    } catch (e) {
      notify(errorText(lang, e), true);
    }
  };

  const replay = async (entry: HistoryEntry) => {
    setReplaying(entry.id);
    try {
      const updated = await api.historyReplay(entry.id);
      setEntries((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      notify(t("history.replayed"));
    } catch (e) {
      notify(errorText(lang, e), true);
    } finally {
      setReplaying(null);
    }
  };

  const exportAll = async () => {
    setExporting(true);
    try {
      const path = await api.historyExport();
      notify(t("history.exported"));
      await api.openPath(path).catch(() => undefined);
    } catch (e) {
      notify(errorText(lang, e), true);
    } finally {
      setExporting(false);
    }
  };

  const copy = async (entry: HistoryEntry) => {
    try {
      await api.copyText(entry.text);
      notify(t("history.copied"));
    } catch (e) {
      notify(errorText(lang, e), true);
    }
  };

  return (
    <div className="page">
      <div className="history-head">
        <h1 className="title" style={{ margin: 0 }}>
          {t("history.title")}
        </h1>
        <div className="history-stats">
          <span className="chip-soft">
            <Icon name="file" size={12} />
            {t("history.count", { n: String(entries.length) })}
          </span>
          <span className="chip-soft">
            <Icon name="wave" size={12} />
            {t("history.clips", { n: String(audioCount) })}
          </span>
          <span className="chip-soft">
            <Icon name="layers" size={12} />
            {formatBytes(totalSize)}
          </span>
        </div>
      </div>

      <div className="history-toolbar">
        <div className="history-search">
          <Icon name="search" size={14} />
          <input
            className="input"
            dir="auto"
            placeholder={t("history.search")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <button className="btn" onClick={() => void load()} disabled={loading}>
          <Icon name="refresh" size={14} />
          {t("history.refresh")}
        </button>
        <button
          className="btn"
          onClick={() => info && api.openPath(info.historyDir).catch(() => notify(t("error.generic"), true))}
        >
          <Icon name="folder" size={14} />
          {t("history.folder")}
        </button>
        {entries.length > 0 && (
          <button className="btn" onClick={() => void exportAll()} disabled={exporting}>
            <Icon name="download" size={14} />
            {t("history.export")}
          </button>
        )}
        {entries.length > 0 &&
          (confirmClear ? (
            <button className="btn danger" onClick={() => void clearAll()} onBlur={() => setConfirmClear(false)}>
              <Icon name="trash" size={14} />
              {t("history.confirmClear")}
            </button>
          ) : (
            <button className="btn ghost" onClick={() => setConfirmClear(true)}>
              <Icon name="trash" size={14} />
              {t("history.clear")}
            </button>
          ))}
      </div>

      {!settings.history && <p className="history-note">{t("history.disabled")}</p>}

      {loading && entries.length === 0 && <p className="history-note">{t("history.loading")}</p>}

      {!loading && filtered.length === 0 && (
        <div className="glass history-empty">
          <Icon name="clock" size={26} />
          <b>{query ? t("history.noMatch") : t("history.empty")}</b>
          <small>{query ? t("history.noMatchHint") : t("history.emptyHint")}</small>
        </div>
      )}

      <div className="history-list">
        {filtered.map((entry) => (
          <article className="glass history-card" key={entry.id}>
            <div className="history-meta">
              <span className={`history-source ${entry.source}`}>
                {entry.source === "hotkey"
                  ? t("history.sourceHotkey")
                  : entry.source === "live"
                    ? t("history.sourceLive")
                    : t("history.sourceApp")}
              </span>
              <span>{relativeTime(lang, entry.createdAt)}</span>
              <span className="history-dot">·</span>
              <span className="mono">{clock(entry.duration)}</span>
              {entry.hasAudio && (
                <>
                  <span className="history-dot">·</span>
                  <span className="mono">{formatBytes(entry.size)}</span>
                </>
              )}
              <span className="history-dot">·</span>
              <span className="history-lang">{entry.lang.toUpperCase()}</span>
            </div>

            <p className="history-text" dir="auto">
              {entry.text}
            </p>

            <div className="history-actions">
              {entry.hasAudio && entry.audioPath && (
                <button
                  className={`btn ${playing === entry.id ? "primary" : ""}`}
                  onClick={() => setPlaying(playing === entry.id ? null : entry.id)}
                >
                  <Icon name={playing === entry.id ? "stop" : "play"} size={13} />
                  {playing === entry.id ? t("history.hide") : t("history.play")}
                </button>
              )}
              <button className="btn" onClick={() => void copy(entry)}>
                <Icon name="copy" size={13} />
                {t("history.copy")}
              </button>
              {entry.hasAudio && (
                <button
                  className="btn"
                  disabled={replaying === entry.id}
                  onClick={() => void replay(entry)}
                  title={t("history.replayHint")}
                >
                  <Icon name="refresh" size={13} />
                  {replaying === entry.id ? t("history.replaying") : t("history.replay")}
                </button>
              )}
              <button className="icon-btn" title={t("history.delete")} onClick={() => void remove(entry)}>
                <Icon name="trash" size={14} />
              </button>
            </div>

            {playing === entry.id && entry.audioPath && (
              <audio className="history-audio" controls autoPlay src={convertFileSrc(entry.audioPath)} />
            )}
          </article>
        ))}
      </div>
    </div>
  );
}
