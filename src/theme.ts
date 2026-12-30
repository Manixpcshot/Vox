export type ThemeId =
  | "aurora"
  | "ember"
  | "mint"
  | "onyx"
  | "noel"
  | "slate"
  | "glacier"
  | "plum"
  | "porcelain"
  | "parchment";

/** The single quiet ornament a theme wears behind its glass. */
export type MotifId = "stars" | "rays" | "topo" | "grid" | "snow" | "waves" | "rain" | "arches" | "paper";

export type Theme = {
  id: ThemeId;
  name: string;
  swatch: [string, string, string];
  light?: boolean;
  motif: MotifId;
};

export const THEMES: Theme[] = [
  { id: "aurora", name: "Aurora", swatch: ["#8e9bff", "#6ec4d4", "#0a0c13"], motif: "stars" },
  { id: "ember", name: "Ember", swatch: ["#d99a6c", "#b8735c", "#12100e"], motif: "rays" },
  { id: "mint", name: "Mint", swatch: ["#7fc3a8", "#7fa8c9", "#0a1211"], motif: "topo" },
  { id: "onyx", name: "Onyx", swatch: ["#d7d9e2", "#9aa0b2", "#0b0b0d"], motif: "grid" },
  { id: "noel", name: "Noel", swatch: ["#8fbfa3", "#c88b8b", "#0c1512"], motif: "snow" },
  { id: "slate", name: "Slate", swatch: ["#9aa8bd", "#78899f", "#0c0f13"], motif: "waves" },
  { id: "glacier", name: "Glacier", swatch: ["#8fbcd4", "#6f93b8", "#0a1118"], motif: "rain" },
  { id: "plum", name: "Plum", swatch: ["#b49ad6", "#c78fa6", "#120e15"], motif: "arches" },
  {
    id: "porcelain",
    name: "Porcelain",
    swatch: ["#4e5f80", "#8c7361", "#eceef3"],
    light: true,
    motif: "paper",
  },
  {
    id: "parchment",
    name: "Parchment",
    swatch: ["#6b5a45", "#97795a", "#eee8dc"],
    light: true,
    motif: "rays",
  },
];

export function normalizeTheme(value: string | undefined): ThemeId {
  return (THEMES.find((theme) => theme.id === value)?.id ?? "aurora") as ThemeId;
}

export function themeById(value: string | undefined): Theme {
  const id = normalizeTheme(value);
  return THEMES.find((theme) => theme.id === id) as Theme;
}

export function applyTheme(value: string | undefined): ThemeId {
  const theme = themeById(value);
  document.documentElement.dataset.theme = theme.id;
  document.documentElement.style.colorScheme = theme.light ? "light" : "dark";
  return theme.id;
}
