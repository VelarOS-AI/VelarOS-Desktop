/**
 * @test-meta
 * title: renderer nullish normalization 样式边界
 * summary: 渲染层 · 归一到 null 使用 toNullable，不内联写 value ?? null。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

const NullishNormalizationBoundaryFiles = [
  'components/chat/conversation/layout/ChatConversationPane.tsx',
  'components/debug/builders/ChatDebugModelContextBuilders.tsx',
  'features/workbench/models/actions/workbenchChatDraftHandoff.ts',
  'hooks/chat/state/session/chatSessionDeleteActive.pure.ts',
  'hooks/chat/state/session/chatSessionPersistence.ts',
  'hooks/chat/state/session/chatSessionPersistencePolicy.pure.ts',
  'hooks/chat/state/session/chatSessionTimeTravel.pure.ts',
  'hooks/chat/state/session/sessionBranches.pure.ts',
  'utils/chat/workerThreadDisplay.utils.ts',
] as const

test('renderer nullish values normalize to null through toNullable', () => {
  const violations = NullishNormalizationBoundaryFiles.filter((relativePath) => {
    const source = readFileSync(resolve(RendererDir, relativePath), 'utf8')

    return /\?\?\s*null/u.test(source)
  })

  assert.deepEqual(violations, [])
})
