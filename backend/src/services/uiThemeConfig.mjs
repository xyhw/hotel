import SystemConfig from '../models/SystemConfig.mjs';

export const UI_THEME_PRESET_OPTIONS = ['classic', 'editorial'];
export const DEFAULT_UI_THEME_PRESET = 'classic';
export const UI_THEME_CONFIG_KEY = 'ui.themePreset';

export function normalizeUiThemePreset(value) {
  const preset = String(value || '').trim().toLowerCase();
  return UI_THEME_PRESET_OPTIONS.includes(preset) ? preset : DEFAULT_UI_THEME_PRESET;
}

export async function getPublicUiThemeConfig() {
  const row = await SystemConfig.findOne({ key: UI_THEME_CONFIG_KEY }).lean();
  const preset = normalizeUiThemePreset(row?.value);
  return {
    preset,
    defaultPreset: DEFAULT_UI_THEME_PRESET,
    availablePresets: UI_THEME_PRESET_OPTIONS,
  };
}
