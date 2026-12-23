export type Theme = "" | "light" | "dark";
export const applyTheme = (theme: Theme) => {
  if (theme) document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
};
