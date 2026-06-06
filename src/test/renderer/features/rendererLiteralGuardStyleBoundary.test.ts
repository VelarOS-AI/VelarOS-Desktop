/**
 * @test-meta
 * title: renderer literal guard 样式边界
 * summary: 渲染层 · 三值 boolean / null 边界使用 isTrue / isNull，不直接写 strict literal comparison。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

const LiteralGuardBoundaryFiles = [
  'components/chat/conversation/layout/ChatConversationPane.tsx',
  'components/debug/builders/ChatDebugModelContextBuilders.tsx',
  'hooks/chat/composer/useChatComposerDraftState.ts',
  'hooks/chat/state/session/chatSessionPersistence.ts',
  'hooks/chat/state/session/conversationCheckpoints.pure.ts',
  'hooks/chat/state/stream/chatStreamRuntime.shared.ts',
  'utils/chat/thinkingTranslation.utils.ts',
  'utils/storage/localStorageStore.ts',
] as const

const StrictLiteralComparisonPattern = /(?:===|!==)\s*(?:true|null)\b/u

test('renderer trinary guards avoid strict literal comparisons', () => {
  const violations = LiteralGuardBoundaryFiles.filter((relativePath) => {
    const source = readFileSync(resolve(RendererDir, relativePath), 'utf8')

    return StrictLiteralComparisonPattern.test(source)
  })

  assert.deepEqual(violations, [])
})
