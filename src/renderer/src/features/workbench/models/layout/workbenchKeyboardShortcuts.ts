/**
 * 工作台键盘快捷键模型。
 *
 * 解析与匹配两步原本是 ~50 行自研逻辑，本版本改用 `tinykeys` 的 `parseKeybinding`
 * + `matchKeyBindingPress`：
 *  - 我们把外部统一写法 `"Mod+P"` 翻译成 tinykeys 的 `"$mod+P"`；tinykeys 会按 `navigator.platform`
 *    把 `$mod` 解析成 Mac 上的 `Meta`、其它平台上的 `Control`，比历史"任意一个主修饰键都算 Mod"
 *    的实现更贴近原生 UX。
 *  - 测试可能直接传裸字段 KeyboardEventLike（无 `getModifierState`），用一层 shim 适配 tinykeys 的
 *    标准 KeyboardEvent 期望。
 *
 * 显示格式 / 持久化 / 捕获（事件 → 短串）是 app 特化逻辑，仍由本文件内部实现。
 */

import {
  type KeyBindingPress,
  matchKeyBindingPress,
  parseKeybinding,
} from 'tinykeys'

const log = Log.tag('workbench-keyboard-shortcuts')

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

/**
 * 把外部统一写法 `"Mod+P"` 翻译为 tinykeys 的 `"$mod+P"`，让 `parseKeybinding` 直接消费。
 *
 * 单词边界匹配避免误伤 `"Modify"` / `"Mode"` 这类合法 key 名（虽然 keymap 不会出现，但保险起见）。
 */
function toTinykeysSyntax(shortcut: string): string {
  return shortcut.replace(/\bMod\b/g, '$mod')
}

const parsedShortcutCache = new Map<string, KeyBindingPress | null>()

function parseTinykeysShortcut(shortcut: string): KeyBindingPress | null {
  if (parsedShortcutCache.has(shortcut)) {
    return parsedShortcutCache.get(shortcut) ?? null
  }
  try {
    const presses = parseKeybinding(toTinykeysSyntax(shortcut))
    // 当前只支持单 press（"Mod+P"），不接受多键序列（"g g"）。
    if (presses.length !== 1) {
      parsedShortcutCache.set(shortcut, null)
      return null
    }
    const press = presses[0]
    if (!press) {
      parsedShortcutCache.set(shortcut, null)
      return null
    }
    const [, key] = press
    if (typeof key === 'string' && !isSupportedShortcutKey(normalizeShortcutKey(key))) {
      parsedShortcutCache.set(shortcut, null)
      return null
    }
    parsedShortcutCache.set(shortcut, press)
    return press
  } catch (error) {
    log.debug('快捷键解析失败', { shortcut, error })
    parsedShortcutCache.set(shortcut, null)
    return null
  }
}

/**
 * tinykeys 的 `matchKeyBindingPress` 内部用 `event.getModifierState(name)` 判断修饰键。
 * 真实 KeyboardEvent 自带这个方法；测试用裸字段 `{ altKey, ctrlKey, key, metaKey, shiftKey }`
 * 时缺这个方法 —— shim 一层让两种调用都能走同一路径。
 */
function toMatchableEvent(event: WorkbenchKeyboardEventLike): KeyboardEvent {
  if (typeof (event as Partial<KeyboardEvent>).getModifierState === 'function') {
    return event as KeyboardEvent
  }

  const shim = {
    altKey: event.altKey,
    ctrlKey: event.ctrlKey,
    key: event.key,
    metaKey: event.metaKey,
    shiftKey: event.shiftKey,
    code: '',
    getModifierState(name: string): boolean {
      if (name === 'Alt' || name === 'AltGraph') return event.altKey
      if (name === 'Control') return event.ctrlKey
      if (name === 'Meta') return event.metaKey
      if (name === 'Shift') return event.shiftKey
      return false
    },
  }
  return shim as unknown as KeyboardEvent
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

  const functionKeyNumber = +functionKeyMatch[1]
  return functionKeyNumber >= 1 && functionKeyNumber <= 24
}

function shortcutMatchesEvent(shortcut: string, event: WorkbenchKeyboardEventLike): boolean {
  const press = parseTinykeysShortcut(shortcut)
  if (!press) {
    return false
  }
  return matchKeyBindingPress(toMatchableEvent(event), press)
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
  platform: string = navigator.platform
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
        typeof shortcut === 'string' && parseTinykeysShortcut(shortcut)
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
  } catch (error) {
    log.warn('工作台快捷键配置读取失败', { error })
    return DEFAULT_WORKBENCH_KEYBOARD_SHORTCUT_MAP
  }
}

export function saveWorkbenchKeyboardShortcutMap(
  map: WorkbenchKeyboardShortcutMap,
  storage: Storage = window.localStorage,
  target: Window = window
): void {
  const normalized = normalizeWorkbenchKeyboardShortcutMap(map)
  storage.setItem(STORAGE_KEY, JSON.stringify(normalized))
  target.dispatchEvent(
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
