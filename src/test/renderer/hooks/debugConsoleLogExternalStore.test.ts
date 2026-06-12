/**
 * @test-meta
 * title: 调试 console / log external store 快照
 * summary: Renderer · console 与 log 调试 hook 的 getSnapshot 在无 store 变更时保持引用稳定。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { readStableConsoleSnapshot } from '../../../renderer/src/hooks/debug/debugConsoleExternalStore'
import {
  getDebugLogRecords,
  getDebugLogStoreRevision,
} from '../../../renderer/src/hooks/debug/debugLogBridge'
import { readStableDebugLogSnapshot } from '../../../renderer/src/hooks/debug/debugLogExternalStore'
import {
  getRuntimeInspectionConsoleEntries,
  getRuntimeInspectionConsoleRevision,
  installRuntimeInspectionBuffer,
} from '../../../renderer/src/utils/debug/runtimeInspectionBuffer'

function ensureWindowForRuntimeInspectionTests(): void {
  if (globalThis.window === undefined) {
    ;(globalThis as typeof globalThis & { window: Window & typeof globalThis }).window =
      {} as Window & typeof globalThis
  }
}

test('runtime inspection console snapshot stays stable between reads', async () => {
  ensureWindowForRuntimeInspectionTests()
  installRuntimeInspectionBuffer()

  const revisionBefore = getRuntimeInspectionConsoleRevision()
  const first = readStableConsoleSnapshot(getRuntimeInspectionConsoleEntries)
  const second = readStableConsoleSnapshot(getRuntimeInspectionConsoleEntries)

  assert.equal(first, second)
  assert.equal(getRuntimeInspectionConsoleRevision(), revisionBefore)

  console.log('debug-console-snapshot-test')
  await new Promise<void>((resolve) => {
    queueMicrotask(resolve)
  })
  assert.ok(getRuntimeInspectionConsoleRevision() > revisionBefore)

  const third = readStableConsoleSnapshot(getRuntimeInspectionConsoleEntries)
  const fourth = readStableConsoleSnapshot(getRuntimeInspectionConsoleEntries)
  assert.equal(third, fourth)
  assert.notEqual(first, third)
})

test('debug log snapshot stays stable between reads', () => {
  const revisionBefore = getDebugLogStoreRevision()
  const first = readStableDebugLogSnapshot()
  const second = readStableDebugLogSnapshot()

  assert.equal(first, second)
  assert.equal(getDebugLogStoreRevision(), revisionBefore)
  assert.equal(getDebugLogRecords(), first)
})
