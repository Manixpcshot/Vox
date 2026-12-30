import { useMemo, useState } from "react";
import { translate, type UiLang } from "../i18n";
import { Icon } from "./Icons";

type Block =
  | { kind: "section"; text: string }
  | { kind: "bullet"; text: string; tag?: "new" | "fix" | "fast" }
  | { kind: "text"; text: string };

const TAGS: Record<string, "new" | "fix" | "fast" | undefined> = {
  feat: "new",
  feature: "new",
  fix: "fix",
  perf: "fast",
  refactor: undefined,
  docs: undefined,
  chore: undefined,
  style: undefined,
  test: undefined,
};

/** `feat(ui): thing` → `{ tag: "new", text: "thing" }` */
function splitPrefix(line: string): { tag?: "new" | "fix" | "fast"; text: string } {
  const match = line.match(/^(feat|feature|fix|perf|refactor|docs|chore|style|test)(\([^)]*\))?!?:\s*(.*)$/i);
  if (!match) return { text: line };
  return { tag: TAGS[match[1].toLowerCase()], text: match[3] || line };
}

/** Markdown-lite: sections, bullets, `code`, **bold**, [links](url). */
function parse(markdown: string): Block[] {
  const blocks: Block[] = [];
  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    if (/^#{1,6}\s+/.test(line)) {
      blocks.push({ kind: "section", text: line.replace(/^#{1,6}\s+/, "").trim() });
      continue;
    }
    if (/^[-*+]\s+/.test(line)) {
      const body = line.replace(/^[-*+]\s+/, "").trim();
      const { tag, text } = splitPrefix(body);
      blocks.push({ kind: "bullet", text, tag });
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      blocks.push({ kind: "text", text: line.replace(/^\d+\.\s+/, "").trim() });
      continue;
    }
    blocks.push({ kind: "text", text: line.trim() });
  }
  return blocks;
}

/** Tiny inline renderer: bold, inline code, links become plain text. */
function inline(text: string, key: string) {
  const cleaned = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1");
  const parts = cleaned.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return parts.map((part, index) => {
    const id = `${key}-${index}`;
    if (part.startsWith("**") && part.endsWith("**")) return <b key={id}>{part.slice(2, -2)}</b>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={id}>{part.slice(1, -1)}</code>;
    return <span key={id}>{part}</span>;
  });
}

/**
 * Release body straight from `latest.json`, rendered as a small article:
 * section headings, bullet lists with NEW / FIX / FAST badges, and a fade with
 * "show all" when it gets long.
 */
export default function ReleaseNotes({ text, lang }: { text: string; lang: UiLang }) {
  const blocks = useMemo(() => parse(text), [text]);
  const [open, setOpen] = useState(false);
  const t = translate;
  const long = blocks.length > 6;

  if (blocks.length === 0) return null;

  return (
    <div className="relnotes">
      <div className={`relnotes-body ${!open && long ? "clamped" : ""}`}>
        {blocks.map((block, index) => {
          const key = `b-${index}`;
          if (block.kind === "section") {
            return (
              <h4 className="relnotes-section" key={key}>
                {inline(block.text, key)}
              </h4>
            );
          }
          if (block.kind === "bullet") {
            return (
              <div className="relnotes-item" key={key}>
                {block.tag ? (
                  <span className={`relnotes-tag ${block.tag}`}>
                    {t(lang, block.tag === "new" ? "update.tagNew" : block.tag === "fix" ? "update.tagFix" : "update.tagFast")}
                  </span>
                ) : (
                  <span className="relnotes-dot" />
                )}
                <span>{inline(block.text, key)}</span>
              </div>
            );
          }
          return (
            <p className="relnotes-text" key={key}>
              {inline(block.text, key)}
            </p>
          );
        })}
      </div>
      {long && (
        <button className="relnotes-more" onClick={() => setOpen((v) => !v)}>
          <Icon name={open ? "arrowUp" : "arrowDown"} size={13} />
          {open ? t(lang, "update.showLess") : t(lang, "update.showMore")}
        </button>
      )}
    </div>
  );
}
