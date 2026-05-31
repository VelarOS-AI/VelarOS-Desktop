/**
 * @test-meta
 * title: 偏好
 * summary: 渲染层 · 功能：验证偏好的核心行为与回归场景。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  DEFAULT_WORKBENCH_PREFERENCES,
  normalizeWorkbenchPreferences,
  readWorkbenchPreferences,
  saveWorkbenchPreferences,
} from '../../../../renderer/src/features/workbench/models/settings/workbenchPreferences'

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

test('workbench preferences normalize invalid values and clamp editor metrics', () => {
  assert.deepEqual(
    normalizeWorkbenchPreferences({
      accent: 'pink' as any,
      density: 'huge' as any,
      editorFontSize: 99,
      editorLineHeight: 2,
      theme: 'neon' as any,
    }),
    {
      ...DEFAULT_WORKBENCH_PREFERENCES,
      editorFontSize: 18,
      editorLineHeight: 17,
    }
  )
})

test('workbench preferences persist only the isolated workbench setting shape', () => {
  const localStorage = storage()

  saveWorkbenchPreferences(
    {
      accent: 'teal',
      density: 'compact',
      editorFontSize: 13,
      editorLineHeight: 21,
      theme: 'darcula',
    },
    localStorage,
    eventTarget()
  )

  assert.deepEqual(readWorkbenchPreferences(localStorage), {
    accent: 'teal',
    density: 'compact',
    editorFontSize: 13,
    editorLineHeight: 21,
    theme: 'darcula',
  })
})
