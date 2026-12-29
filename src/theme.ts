export type ThemeId = "aurora" | "ember" | "mint" | "onyx" | "porcelain";

export type Theme = {
  id: ThemeId;
  name: string;
  swatch: [string, string, string];
  light?: boolean;
};

export const THEMES: Theme[] = [
  { id: "aurora", name: "Aurora", swatch: ["#7c5cff", "#23d5e6", "#0b0f1a"] },
  { id: "ember", name: "Ember", swatch: ["#ff7a3d", "#ff2d78", "#140708"] },
  { id: "mint", name: "Mint", swatch: ["#2ee6a8", "#46b4ff", "#03110d"] },
  { id: "onyx", name: "Onyx", swatch: ["#e9eaf2", "#8b90a8", "#08080b"] },
  { id: "porcelain", name: "Porcelain", swatch: ["#5b4bff", "#12b5c9", "#eef0f7"], light: true },
];

export function normalizeTheme(value: string | undefined): ThemeId {
  return (THEMES.find((theme) => theme.id === value)?.id ?? "aurora") as ThemeId;
}

export function applyTheme(value: string | undefined): ThemeId {
  const id = normalizeTheme(value);
  const theme = THEMES.find((t) => t.id === id) as Theme;
  document.documentElement.dataset.theme = id;
  document.documentElement.style.colorScheme = theme.light ? "light" : "dark";
  return id;
}
