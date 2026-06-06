/**
 * @test-meta
 * title: renderer type guard 样式边界
 * summary: 渲染层 · 简单运行时类型判断使用全局语义 guard，不直接写 raw typeof。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

const TypeGuardBoundaries = [
  {
    name: 'renderer-preferences',
    path: 'hooks/app/preferences/rendererPreferences.ts',
    pattern: /typeof\s+preferences\?\.(?:locale|debugFeaturesEnabled|showTranslationKeys)\s*===/u,
  },
  {
    name: 'chat-stream-message',
    path: 'hooks/chat/state/stream/chatStreamMessage.shared.ts',
    pattern: /typeof\s+value\s*===\s*['"]string['"]/u,
  },
  {
    name: 'thinking-translation',
    path: 'utils/chat/thinkingTranslation.utils.ts',
    pattern: /typeof\s+block\.translatedText\s*===\s*['"]string['"]/u,
  },
  {
    name: 'local-storage-object',
    path: 'utils/storage/localStorageStore.ts',
    pattern: /typeof\s+value\s*!==\s*['"]object['"]/u,
  },
  {
    name: 'debug-context-finite-number',
    path: 'components/debug/builders/ChatDebugModelContextBuilders.tsx',
    pattern: /typeof\s+value\s*===\s*['"]number['"]\s*&&\s*Number\.isFinite\(value\)/u,
  },
  {
    name: 'session-persistence-finite-number',
    path: 'hooks/chat/state/session/chatSessionPersistence.ts',
    pattern: /typeof\s+value\s*===\s*['"]number['"]\s*&&\s*Number\.isFinite\(value\)/u,
  },
] as const

test('renderer runtime type checks use semantic guards', () => {
  const violations = TypeGuardBoundaries
    .filter(({ path, pattern }) => pattern.test(readFileSync(resolve(RendererDir, path), 'utf8')))
    .map(({ name }) => name)

  assert.deepEqual(violations, [])
})
