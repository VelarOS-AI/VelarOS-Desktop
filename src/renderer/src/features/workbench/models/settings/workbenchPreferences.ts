import type { CSSProperties } from 'react'

const log = Log.tag('workbench-preferences')

export type WorkbenchThemeId = 'light' | 'classic' | 'graphite' | 'darcula'
export type WorkbenchDensity = 'compact' | 'balanced' | 'comfortable'
export type WorkbenchAccent = 'blue' | 'teal' | 'amber' | 'violet'

export interface WorkbenchPreferences {
  accent: WorkbenchAccent
  density: WorkbenchDensity
  editorFontSize: number
  editorLineHeight: number
  theme: WorkbenchThemeId
}

export const DEFAULT_WORKBENCH_PREFERENCES: WorkbenchPreferences = {
  accent: 'blue',
  density: 'balanced',
  editorFontSize: 12.5,
  editorLineHeight: 20.25,
  theme: 'light',
}

export const WORKBENCH_PREFERENCES_CHANGED_EVENT = 'velaros:workbench-preferences-changed'

const STORAGE_KEY = 'velaros.workbench.preferences.v1'

const WorkbenchThemes = new Set<WorkbenchThemeId>(['light', 'classic', 'graphite', 'darcula'])
const WorkbenchDensities = new Set<WorkbenchDensity>(['compact', 'balanced', 'comfortable'])
const WorkbenchAccents = new Set<WorkbenchAccent>(['blue', 'teal', 'amber', 'violet'])

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback
  }

  return Math.min(max, Math.max(min, value))
}

function normalizeChoice<T extends string>(
  value: unknown,
  allowed: ReadonlySet<T>,
  fallback: T
): T {
  return typeof value === 'string' && allowed.has(value as T) ? (value as T) : fallback
}

export function normalizeWorkbenchPreferences(
  preferences: Partial<WorkbenchPreferences> | undefined
): WorkbenchPreferences {
  return {
    accent: normalizeChoice(
      preferences?.accent,
      WorkbenchAccents,
      DEFAULT_WORKBENCH_PREFERENCES.accent
    ),
    density: normalizeChoice(
      preferences?.density,
      WorkbenchDensities,
      DEFAULT_WORKBENCH_PREFERENCES.density
    ),
    editorFontSize: clampNumber(
      preferences?.editorFontSize,
      11,
      18,
      DEFAULT_WORKBENCH_PREFERENCES.editorFontSize
    ),
    editorLineHeight: clampNumber(
      preferences?.editorLineHeight,
      17,
      28,
      DEFAULT_WORKBENCH_PREFERENCES.editorLineHeight
    ),
    theme: normalizeChoice(
      preferences?.theme,
      WorkbenchThemes,
      DEFAULT_WORKBENCH_PREFERENCES.theme
    ),
  }
}

export function readWorkbenchPreferences(
  storage: Storage = window.localStorage
): WorkbenchPreferences {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) {
      return DEFAULT_WORKBENCH_PREFERENCES
    }

    return normalizeWorkbenchPreferences(JSON.parse(raw) as Partial<WorkbenchPreferences>)
  } catch (error) {
    log.warn('工作台偏好读取失败', { error })
    return DEFAULT_WORKBENCH_PREFERENCES
  }
}

export function saveWorkbenchPreferences(
  preferences: WorkbenchPreferences,
  storage: Storage = window.localStorage,
  target: Window = window
): void {
  const normalized = normalizeWorkbenchPreferences(preferences)
  storage.setItem(STORAGE_KEY, JSON.stringify(normalized))
  target.dispatchEvent(
    new CustomEvent(WORKBENCH_PREFERENCES_CHANGED_EVENT, {
      detail: normalized,
    })
  )
}

export function getWorkbenchPreferencesStyle(preferences: WorkbenchPreferences): CSSProperties {
  return {
    '--workbench-editor-font-size': `${preferences.editorFontSize}px`,
    '--workbench-editor-line-height': `${preferences.editorLineHeight}px`,
  } as CSSProperties
}
