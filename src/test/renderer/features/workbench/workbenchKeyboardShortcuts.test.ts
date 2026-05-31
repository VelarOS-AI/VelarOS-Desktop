/**
 * @test-meta
 * title: 键盘快捷键
 * summary: 渲染层 · 功能：验证键盘快捷键的核心行为与回归场景。
 * area: renderer
 */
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

  public getItem(key: string): Nullable<string> {
    return this.values.get(key) ?? null
  }

  public setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

function storage(): Storage {
  return new MemoryLocalStorage() as any
}

function eventTarget(): Window {
  return { dispatchEvent: () => true } as any
}

test('workbench keyboard shortcuts normalize, persist, and dispatch custom keymaps', () => {
  const localStorage = storage()
  const customKeymap = normalizeWorkbenchKeyboardShortcutMap({
    ...DEFAULT_WORKBENCH_KEYBOARD_SHORTCUT_MAP,
    'save-current': 'Mod+K',
    'toggle-actions': 'definitely-not-a-shortcut',
  })

  saveWorkbenchKeyboardShortcutMap(customKeymap, localStorage, eventTarget())

  const savedKeymap = readWorkbenchKeyboardShortcutMap(localStorage)
  assert.equal(savedKeymap['save-current'], 'Mod+K')
  assert.equal(
    savedKeymap['toggle-actions'],
    DEFAULT_WORKBENCH_KEYBOARD_SHORTCUT_MAP['toggle-actions']
  )

  // tinykeys 按 `navigator.platform` 把 `$mod` 解析为 Mac 的 Meta、其它平台的 Control。
  // 测试用对应平台的修饰键，断言"Mod+K"在两种环境下都能被识别。
  const isMacPlatform =
    globalThis.navigator != null && /Mac|iPod|iPhone|iPad/.test(globalThis.navigator.platform ?? '')
  assert.equal(
    getWorkbenchKeyboardShortcut(
      {
        altKey: false,
        ctrlKey: !isMacPlatform,
        key: 'k',
        metaKey: isMacPlatform,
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
