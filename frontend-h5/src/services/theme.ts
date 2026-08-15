export const THEME_PRESET_OPTIONS = ['classic', 'editorial'] as const
export type ThemePreset = typeof THEME_PRESET_OPTIONS[number]

export const DEFAULT_THEME_PRESET: ThemePreset = 'classic'
export const THEME_STORAGE_KEY = 'hotelradar_ui_theme_preset'

export function normalizeThemePreset(value?: string | null): ThemePreset {
  const preset = String(value || '').trim().toLowerCase()
  return (THEME_PRESET_OPTIONS as readonly string[]).includes(preset)
    ? (preset as ThemePreset)
    : DEFAULT_THEME_PRESET
}

export function getStoredThemePreset(): ThemePreset {
  if (typeof window === 'undefined') return DEFAULT_THEME_PRESET
  try {
    return normalizeThemePreset(window.localStorage.getItem(THEME_STORAGE_KEY))
  } catch {
    return DEFAULT_THEME_PRESET
  }
}

function persistThemePreset(preset: ThemePreset) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preset)
  } catch {}
}

export function applyThemePreset(value?: string | null) {
  const preset = normalizeThemePreset(value)
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-ui-theme', preset)
  }
  persistThemePreset(preset)
  return preset
}

export async function fetchThemePreset(): Promise<ThemePreset> {
  const res = await fetch('/api/ui/theme', { cache: 'no-store' })
  if (!res.ok) throw new Error(`theme_fetch_failed_${res.status}`)
  const data = await res.json().catch(() => ({}))
  return normalizeThemePreset(data?.preset)
}

export async function bootstrapThemePreset() {
  const cached = applyThemePreset(getStoredThemePreset())
  try {
    const remote = applyThemePreset(await fetchThemePreset())
    return remote
  } catch {
    return cached
  }
}
