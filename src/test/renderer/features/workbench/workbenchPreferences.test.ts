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
  return new MemoryLocalStorage() as unknown as Storage
}

function eventTarget(): Window {
  return { dispatchEvent: () => true } as unknown as Window
}

test('workbench preferences normalize invalid values and clamp editor metrics', () => {
  assert.deepEqual(
    normalizeWorkbenchPreferences({
      accent: 'pink' as never,
      density: 'huge' as never,
      editorFontSize: 99,
      editorLineHeight: 2,
      theme: 'neon' as never,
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
