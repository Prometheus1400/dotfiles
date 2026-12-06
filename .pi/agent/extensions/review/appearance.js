export const preferenceKey = "pi-review-preferences";
export const uiThemes = { system: "System", graphite: "Graphite", mocha: "Catppuccin Mocha", paper: "Light" };
export const defaultUiTheme = "mocha";
export const choice = (choices, value) => (typeof value === "string" && Object.hasOwn(choices, value) ? value : "");
export const osTheme = matchMedia("(prefers-color-scheme: dark)");

export function readPreferences() {
  try {
    return JSON.parse(localStorage.getItem(preferenceKey)) ?? {};
  } catch {
    return {};
  }
}

export function writePreference(key, value) {
  const preferences = { ...readPreferences() };
  if (value === "") delete preferences[key];
  else preferences[key] = value;
  try {
    localStorage.setItem(preferenceKey, JSON.stringify(preferences));
  } catch {
    /* Preferences still work in this tab. */
  }
}

export function applyUiTheme(theme) {
  document.documentElement.dataset.theme = theme === "system" ? (osTheme.matches ? "graphite" : "paper") : theme;
}
