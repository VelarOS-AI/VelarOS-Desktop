export type WorkbenchKeyboardShortcutAction =
  | 'close-right-tool'
  | 'quick-open'
  | 'run-last-command'
  | 'save-all'
  | 'save-current'
  | 'toggle-actions'
  | 'toggle-changes'
  | 'toggle-outline'
  | 'toggle-problems'

export interface WorkbenchKeyboardShortcutDefinition {
  action: WorkbenchKeyboardShortcutAction
  defaultShortcut: string
}

export type WorkbenchKeyboardShortcutMap = Record<WorkbenchKeyboardShortcutAction, string>

interface WorkbenchKeyboardEventLike {
  altKey: boolean
  ctrlKey: boolean
  key: string
  metaKey: boolean
  shiftKey: boolean
}

export const WORKBENCH_KEYMAP_CHANGED_EVENT = 'velaros:workbench-keymap-changed'

const STORAGE_KEY = 'velaros.workbench.keymap.v1'
const SUPPORTED_NAMED_SHORTCUT_KEYS = new Set([
  'Backspace',
  'Delete',
  'End',
  'Enter',
  'Escape',
  'Home',
  'PageDown',
  'PageUp',
  'Space',
  'Tab',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
])

export const WORKBENCH_KEYBOARD_SHORTCUT_DEFINITIONS: WorkbenchKeyboardShortcutDefinition[] = [
  { action: 'quick-open', defaultShortcut: 'Mod+P' },
  { action: 'save-current', defaultShortcut: 'Mod+S' },
  { action: 'save-all', defaultShortcut: 'Mod+Shift+S' },
  { action: 'run-last-command', defaultShortcut: 'Mod+Enter' },
  { action: 'toggle-outline', defaultShortcut: 'Mod+Shift+O' },
  { action: 'toggle-problems', defaultShortcut: 'Mod+Shift+I' },
  { action: 'toggle-changes', defaultShortcut: 'Mod+Shift+G' },
  { action: 'toggle-actions', defaultShortcut: 'Mod+Shift+A' },
  { action: 'close-right-tool', defaultShortcut: 'Escape' },
]

export const DEFAULT_WORKBENCH_KEYBOARD_SHORTCUT_MAP =
  WORKBENCH_KEYBOARD_SHORTCUT_DEFINITIONS.reduce<WorkbenchKeyboardShortcutMap>(
    (map, definition) => ({
      ...map,
      [definition.action]: definition.defaultShortcut,
    }),
    {} as WorkbenchKeyboardShortcutMap
  )

function eventHasPrimaryModifier(event: WorkbenchKeyboardEventLike): boolean {
  return event.metaKey || event.ctrlKey
}

function normalizeShortcutKey(key: string): string {
  const normalized = key.trim()
  if (!normalized) {
    return ''
  }

  const lower = normalized.toLowerCase()
  if (lower === ' ') {
    return 'Space'
  }

  if (lower === 'escape' || lower === 'esc') {
    return 'Escape'
  }

  if (lower === 'enter' || lower === 'return') {
    return 'Enter'
  }

  if (lower === 'arrowup') {
    return 'ArrowUp'
  }

  if (lower === 'arrowdown') {
    return 'ArrowDown'
  }

  if (lower === 'arrowleft') {
    return 'ArrowLeft'
  }

  if (lower === 'arrowright') {
    return 'ArrowRight'
  }

  if (/^f\d{1,2}$/i.test(normalized)) {
    return normalized.toUpperCase()
  }

  if (normalized.length === 1) {
    return normalized.toUpperCase()
  }

  return normalized[0].toUpperCase() + normalized.slice(1)
}

function isSupportedShortcutKey(key: string): boolean {
  if (key.length === 1) {
    return true
  }

  if (SUPPORTED_NAMED_SHORTCUT_KEYS.has(key)) {
    return true
  }

  const functionKeyMatch = /^F(\d{1,2})$/.exec(key)
  if (!functionKeyMatch) {
    return false
  }

  const functionKeyNumber = Number(functionKeyMatch[1])
  return functionKeyNumber >= 1 && functionKeyNumber <= 24
}

function parseShortcut(shortcut: string): {
  alt: boolean
  key: string
  mod: boolean
  shift: boolean
} | null {
  const parts = shortcut
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean)
  if (!parts.length) {
    return null
  }

  const key = normalizeShortcutKey(parts.at(-1) ?? '')
  if (!key || !isSupportedShortcutKey(key)) {
    return null
  }

  const modifierParts = new Set(parts.slice(0, -1).map((part) => part.toLowerCase()))
  return {
    alt: modifierParts.has('alt') || modifierParts.has('option'),
    key,
    mod: modifierParts.has('mod') || modifierParts.has('cmd') || modifierParts.has('ctrl'),
    shift: modifierParts.has('shift'),
  }
}

function shortcutMatchesEvent(shortcut: string, event: WorkbenchKeyboardEventLike): boolean {
  const parsed = parseShortcut(shortcut)
  if (!parsed) {
    return false
  }

  return (
    parsed.mod === eventHasPrimaryModifier(event) &&
    parsed.alt === event.altKey &&
    parsed.shift === event.shiftKey &&
    parsed.key.toLowerCase() === normalizeShortcutKey(event.key).toLowerCase()
  )
}

export function shortcutFromWorkbenchKeyboardEvent(
  event: WorkbenchKeyboardEventLike
): string | null {
  const key = normalizeShortcutKey(event.key)
  if (
    !key ||
    !isSupportedShortcutKey(key) ||
    key === 'Alt' ||
    key === 'Control' ||
    key === 'Meta' ||
    key === 'Shift' ||
    key === 'Dead'
  ) {
    return null
  }

  const parts: string[] = []
  if (eventHasPrimaryModifier(event)) {
    parts.push('Mod')
  }
  if (event.altKey) {
    parts.push('Alt')
  }
  if (event.shiftKey) {
    parts.push('Shift')
  }
  parts.push(key)

  return parts.join('+')
}

export function formatWorkbenchShortcutForPlatform(
  shortcut: string,
  platform: string = typeof navigator === 'undefined' ? '' : navigator.platform
): string {
  const isMac = /Mac|iPhone|iPad/i.test(platform)
  return shortcut.replace(/\bMod\b/g, isMac ? 'Cmd' : 'Ctrl')
}

export function normalizeWorkbenchKeyboardShortcutMap(
  map: Partial<WorkbenchKeyboardShortcutMap> | undefined
): WorkbenchKeyboardShortcutMap {
  return WORKBENCH_KEYBOARD_SHORTCUT_DEFINITIONS.reduce<WorkbenchKeyboardShortcutMap>(
    (result, definition) => {
      const shortcut = map?.[definition.action]
      result[definition.action] =
        typeof shortcut === 'string' && parseShortcut(shortcut)
          ? shortcut
          : definition.defaultShortcut
      return result
    },
    {} as WorkbenchKeyboardShortcutMap
  )
}

export function readWorkbenchKeyboardShortcutMap(
  storage: Storage = window.localStorage
): WorkbenchKeyboardShortcutMap {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) {
      return DEFAULT_WORKBENCH_KEYBOARD_SHORTCUT_MAP
    }

    return normalizeWorkbenchKeyboardShortcutMap(
      JSON.parse(raw) as Partial<WorkbenchKeyboardShortcutMap>
    )
  } catch {
    return DEFAULT_WORKBENCH_KEYBOARD_SHORTCUT_MAP
  }
}

export function saveWorkbenchKeyboardShortcutMap(
  map: WorkbenchKeyboardShortcutMap,
  storage: Storage = window.localStorage,
  target: Window | null = typeof window === 'undefined' ? null : window
): void {
  const normalized = normalizeWorkbenchKeyboardShortcutMap(map)
  storage.setItem(STORAGE_KEY, JSON.stringify(normalized))
  target?.dispatchEvent(
    new CustomEvent(WORKBENCH_KEYMAP_CHANGED_EVENT, {
      detail: normalized,
    })
  )
}

export function getWorkbenchKeyboardShortcut(
  event: WorkbenchKeyboardEventLike,
  keymap: WorkbenchKeyboardShortcutMap = DEFAULT_WORKBENCH_KEYBOARD_SHORTCUT_MAP
): WorkbenchKeyboardShortcutAction | null {
  const action = WORKBENCH_KEYBOARD_SHORTCUT_DEFINITIONS.find((definition) =>
    shortcutMatchesEvent(keymap[definition.action], event)
  )?.action

  return action ?? null
}
