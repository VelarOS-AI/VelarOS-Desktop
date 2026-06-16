/**
 * @test-meta
 * title: 渲染器偏好
 * summary: 渲染层 · 偏好：验证 renderer preferences 的持久化与跨 provider 同步。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { DefaultRendererPreferences } from '@velaros/core/constants/config'

import {
  loadRendererPreferences,
  saveRendererPreferences,
} from '../../../renderer/src/hooks/app/preferences/rendererPreferences'

const RENDERER_PREFERENCES_STORAGE_KEY = 'renderer-preferences'
const RENDERER_PREFERENCES_CHANGED_EVENT = 'velaros:renderer-preferences-changed'

class MemoryLocalStorage {
  private readonly values = new Map<string, string>()

  public getItem(key: string): Nullable<string> {
    return this.values.get(key) ?? null
  }

  public setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

class RecordingEventTarget {
  public readonly events: Array<{ detail?: unknown; type: string }> = []

  public dispatchEvent(event: Event): boolean {
    this.events.push({
      type: event.type,
      detail: (event as CustomEvent).detail,
    })
    return true
  }
}

const TestDir = dirname(fileURLToPath(import.meta.url))

function storage(): Storage {
  return new MemoryLocalStorage() as any
}

test('renderer preferences persist through the provided storage and broadcast same-window changes', () => {
  const rendererStorage = storage()
  const target = new RecordingEventTarget()
  const preferences = {
    locale: 'en-US' as const,
    debugFeaturesEnabled: true,
    showTranslationKeys: true,
    primaryColor: '#2f6fed',
  }

  saveRendererPreferences(preferences, rendererStorage, target as any)

  assert.deepEqual(loadRendererPreferences(rendererStorage), preferences)
  assert.equal(target.events[0]?.type, RENDERER_PREFERENCES_CHANGED_EVENT)
  assert.deepEqual(target.events[0]?.detail, preferences)
})

test('renderer preferences fall back to defaults when stored values are malformed', () => {
  const rendererStorage = storage()
  rendererStorage.setItem(
    RENDERER_PREFERENCES_STORAGE_KEY,
    JSON.stringify({
      locale: 'definitely-not-a-locale',
      debugFeaturesEnabled: 'yes',
      showTranslationKeys: 1,
      primaryColor: 'blue',
    })
  )

  assert.deepEqual(loadRendererPreferences(rendererStorage), DefaultRendererPreferences)
})

test('renderer preferences normalize primary color hex values', () => {
  const rendererStorage = storage()
  rendererStorage.setItem(
    RENDERER_PREFERENCES_STORAGE_KEY,
    JSON.stringify({
      locale: 'zh-CN',
      debugFeaturesEnabled: false,
      showTranslationKeys: false,
      primaryColor: '#ABCDEF',
    })
  )

  assert.deepEqual(loadRendererPreferences(rendererStorage), {
    ...DefaultRendererPreferences,
    primaryColor: '#abcdef',
  })
})

test('renderer preferences state listens for local and cross-window persistence changes', () => {
  const source = readFileSync(
    resolve(
      TestDir,
      '../../../renderer/src/hooks/app/preferences/useRendererPreferencesState.ts'
    ),
    'utf8'
  )

  assert.match(source, /RENDERER_PREFERENCES_CHANGED_EVENT/)
  assert.match(source, /addEventListener\('storage'/)
})
