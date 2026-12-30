import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { translate, type UiLang } from "../i18n";
import { Icon } from "./Icons";

/**
 * The window buttons live inside our own header — the native title bar is gone,
 * so the whole app reads as one surface.
 */
export default function WindowControls({ lang }: { lang: UiLang }) {
  const [maximized, setMaximized] = useState(false);
  const win = getCurrentWindow();

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let alive = true;
    const sync = () => {
      win
        .isMaximized()
        .then((value) => alive && setMaximized(value))
        .catch(() => undefined);
    };
    sync();
    win
      .onResized(sync)
      .then((un) => {
        if (alive) unlisten = un;
        else un();
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [win]);

  return (
    <div className="win-controls">
      <button className="win-btn" onClick={() => win.minimize()} title={translate(lang, "win.minimize")}>
        <Icon name="minimize" size={13} />
      </button>
      <button
        className="win-btn"
        onClick={() => win.toggleMaximize()}
        title={maximized ? translate(lang, "win.restore") : translate(lang, "win.maximize")}
      >
        <Icon name={maximized ? "restore" : "maximize"} size={12} />
      </button>
      <button className="win-btn danger" onClick={() => win.close()} title={translate(lang, "win.close")}>
        <Icon name="close" size={13} />
      </button>
    </div>
  );
}
