import { useEffect, useRef, useState } from "react";
import { translate, type TKey, type UiLang } from "../i18n";
import { Icon } from "./Icons";

type Props = {
  value: string;
  lang: UiLang;
  onChange: (spec: string) => void;
  notify: (msg: string, error?: boolean) => void;
};

function prettyKeys(spec: string): string[] {
  return spec ? spec.split("+").map((key) => key.replace(/^Key/, "").replace(/^Digit/, "")) : [];
}

/** Click, press a combination, done. Esc cancels, 12 s safety timeout. */
export default function HotkeyField({ value, lang, onChange, notify }: Props) {
  const [capturing, setCapturing] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const t = (key: TKey) => translate(lang, key);

  useEffect(() => {
    if (!capturing) return;
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setCapturing(false);
        return;
      }
      if (/^(Control|Alt|Shift|Meta)(Left|Right)$/.test(event.code)) return;
      const mods: string[] = [];
      if (event.ctrlKey) mods.push("Ctrl");
      if (event.altKey) mods.push("Alt");
      if (event.shiftKey) mods.push("Shift");
      if (event.metaKey) mods.push("Super");
      const isFunctionKey = /^F\d{1,2}$/.test(event.code);
      if (mods.length === 0 && !isFunctionKey) {
        notify(t("settings.hotkeyNeedsMod"), true);
        return;
      }
      setCapturing(false);
      window.clearTimeout(timer.current);
      onChange([...mods, event.code].join("+"));
    };
    window.addEventListener("keydown", onKey, true);
    timer.current = window.setTimeout(() => setCapturing(false), 12000);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.clearTimeout(timer.current);
    };
  }, [capturing, onChange, notify, t]);

  const keys = prettyKeys(value);

  return (
    <div className="keys">
      {keys.length === 0 ? (
        <span className="key muted">—</span>
      ) : (
        keys.map((key, index) => (
          <kbd className="key" key={`${key}-${index}`}>
            {key}
          </kbd>
        ))
      )}
      <button className={`btn ${capturing ? "primary" : ""}`} onClick={() => setCapturing((v) => !v)}>
        <Icon name="wave" size={14} />
        {capturing ? t("settings.hotkeyRecording") : t("settings.hotkeyChange")}
      </button>
    </div>
  );
}
