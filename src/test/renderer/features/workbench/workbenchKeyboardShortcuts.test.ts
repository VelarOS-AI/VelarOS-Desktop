import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  DEFAULT_WORKBENCH_KEYBOARD_SHORTCUT_MAP,
  formatWorkbenchShortcutForPlatform,
  getWorkbenchKeyboardShortcut,
  normalizeWorkbenchKeyboardShortcutMap,
  readWorkbenchKeyboardShortcutMap,
  saveWorkbenchKeyboardShortcutMap,
  shortcutFromWorkbenchKeyboardEvent,
} from '../../../../renderer/src/features/workbench/models/layout/workbenchKeyboardShortcuts'

class MemoryLocalStorage {
  private readonly values = new Map<string, string>()

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

function storage(): Storage {
  return new MemoryLocalStorage() as unknown as Storage
}

test('workbench keyboard shortcuts normalize, persist, and dispatch custom keymaps', () => {
  const localStorage = storage()
  const customKeymap = normalizeWorkbenchKeyboardShortcutMap({
    ...DEFAULT_WORKBENCH_KEYBOARD_SHORTCUT_MAP,
    'save-current': 'Mod+K',
    'toggle-actions': 'definitely-not-a-shortcut',
  })

  saveWorkbenchKeyboardShortcutMap(customKeymap, localStorage, null)

  const savedKeymap = readWorkbenchKeyboardShortcutMap(localStorage)
  assert.equal(savedKeymap['save-current'], 'Mod+K')
  assert.equal(
    savedKeymap['toggle-actions'],
    DEFAULT_WORKBENCH_KEYBOARD_SHORTCUT_MAP['toggle-actions']
  )
  assert.equal(
    getWorkbenchKeyboardShortcut(
      {
        altKey: false,
        ctrlKey: true,
        key: 'k',
        metaKey: false,
        shiftKey: false,
      },
      savedKeymap
    ),
    'save-current'
  )
})

test('workbench keyboard shortcuts capture and format platform modifier labels', () => {
  const shortcut = shortcutFromWorkbenchKeyboardEvent({
    altKey: true,
    ctrlKey: false,
    key: 'p',
    metaKey: true,
    shiftKey: true,
  })

  assert.equal(shortcut, 'Mod+Alt+Shift+P')
  assert.equal(formatWorkbenchShortcutForPlatform(shortcut ?? '', 'MacIntel'), 'Cmd+Alt+Shift+P')
  assert.equal(formatWorkbenchShortcutForPlatform(shortcut ?? '', 'Win32'), 'Ctrl+Alt+Shift+P')
})
