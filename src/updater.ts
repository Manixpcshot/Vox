import { useCallback, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { check as checkUpdate, type DownloadEvent as PluginDownloadEvent, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

export type UpdateStatus = "idle" | "checking" | "latest" | "available" | "downloading" | "installing" | "error";

export type UpdaterInfo = {
  status: UpdateStatus;
  version?: string;
  notes?: string;
  date?: string;
  pct: number;
  downloaded: number;
  total: number;
  lastCheck?: number;
  error?: string;
};

export type CheckResult = { found: boolean; version?: string; error?: string };

const EMPTY: UpdaterInfo = { status: "idle", pct: 0, downloaded: 0, total: 0 };

/** Re-check for a new release in the background while the app is open. */
export const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * Whole update lifecycle in one place: idle → checking → latest | available →
 * downloading → installing, with the failure message kept instead of thrown so
 * the settings page can show it.
 */
export function useUpdater() {
  const [info, setInfo] = useState<UpdaterInfo>(EMPTY);
  const pending = useRef<Update | null>(null);
  const busy = useRef(false);

  const check = useCallback(async (): Promise<CheckResult> => {
    if (busy.current) return { found: false };
    busy.current = true;
    setInfo((prev) => ({ ...prev, status: "checking", error: undefined }));
    try {
      const found = await checkUpdate({ timeout: 20000 });
      const at = Date.now();
      if (found) {
        pending.current = found;
        setInfo({
          status: "available",
          version: found.version,
          notes: found.body ?? undefined,
          date: found.date ?? undefined,
          pct: 0,
          downloaded: 0,
          total: 0,
          lastCheck: at,
        });
        return { found: true, version: found.version };
      }
      pending.current = null;
      setInfo({ status: "latest", lastCheck: at, pct: 0, downloaded: 0, total: 0 });
      return { found: false };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setInfo((prev) => ({ ...prev, status: "error", error: message, lastCheck: Date.now() }));
      return { found: false, error: message };
    } finally {
      busy.current = false;
    }
  }, []);

  const install = useCallback(async (): Promise<string | null> => {
    const update = pending.current;
    if (!update) return "err/no_update";
    if (busy.current) return null;
    busy.current = true;
    setInfo((s) => ({ ...s, status: "downloading", pct: 0, downloaded: 0, total: 0, error: undefined }));
    try {
      await update.downloadAndInstall((event: PluginDownloadEvent) => {
        if (event.event === "Started") {
          setInfo((s) => ({ ...s, total: event.data.contentLength ?? s.total }));
        } else if (event.event === "Progress") {
          setInfo((s) => {
            const downloaded = s.downloaded + event.data.chunkLength;
            const total = s.total > 0 ? s.total : downloaded;
            return { ...s, downloaded, total, pct: total > 0 ? Math.min(0.99, downloaded / total) : 0 };
          });
        } else if (event.event === "Finished") {
          setInfo((s) => ({ ...s, status: "installing", pct: 1 }));
        }
      });
      // The new exe is on disk now: make Explorer drop the old cached icon before we restart.
      await invoke("refresh_icons").catch(() => undefined);
      await relaunch();
      return null;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setInfo((s) => ({ ...s, status: "error", error: message }));
      return message;
    } finally {
      busy.current = false;
    }
  }, []);

  return { info, check, install };
}
