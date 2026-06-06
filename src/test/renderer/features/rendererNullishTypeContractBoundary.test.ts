/**
 * @test-meta
 * title: renderer nullish type contract 边界
 * summary: 渲染层 · 缺席类型使用 Nullable / LooseOptional，不手写 null union 或 optional Nullable。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

const NullishTypeContractBoundaries = [
  {
    name: 'branch-control-event-target',
    path: 'components/chat/ChatBranchControl.tsx',
    pattern: /EventTarget\s*\|\s*null/u,
  },
  {
    name: 'chat-debug-pane-optional-nullable',
    path: 'components/chat/panes/ChatDebugPane.tsx',
    pattern: /lastContextUsageEstimate\?:\s*Nullable<ChatRuntimeContextUsageEstimate>/u,
  },
  {
    name: 'chat-debug-panel-optional-nullable',
    path: 'components/debug/panel/ChatDebugPanel.tsx',
    pattern: /lastContextUsageEstimate\?:\s*Nullable<ChatRuntimeContextUsageEstimate>/u,
  },
  {
    name: 'chat-debug-surface-optional-nullable',
    path: 'features/chat/surfaces/ChatDebugPaneSurface.tsx',
    pattern: /lastContextUsageEstimate\?:\s*Nullable<ChatRuntimeContextUsageEstimate>/u,
  },
  {
    name: 'worker-thread-display-optional-nullable',
    path: 'utils/chat/workerThreadDisplay.utils.ts',
    pattern: /\?:\s*Nullable<string>/u,
  },
] as const

test('renderer nullish contracts use project aliases', () => {
  const violations = NullishTypeContractBoundaries
    .filter(({ path, pattern }) => pattern.test(readFileSync(resolve(RendererDir, path), 'utf8')))
    .map(({ name }) => name)

  assert.deepEqual(violations, [])
})
