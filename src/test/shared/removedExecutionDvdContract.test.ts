/**
 * title: removed execution DVD contract
 * summary: shared · guards against restoring session-local execution DVD recording and replay artifacts.
 */

import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

const removedFiles = [
  'packages/core/src/chat-stream/ChatExecutionDvd.ts',
  'src/main/storage/chat/ExecutionDvdStore.ts',
  'src/renderer/src/hooks/chat/replay/chatExecutionDvdReplayState.ts',
  'src/renderer/src/hooks/chat/replay/useChatExecutionDvdReplay.ts',
  'src/test/shared/chatExecutionDvd.test.ts',
  'src/test/main/chat/ExecutionCoordinatorDvd.test.ts',
  'src/test/main/chat/ExecutionDvdStore.test.ts',
  'src/test/renderer/hooks/chatExecutionDvdReplayState.test.ts',
]

const filesWithoutDvdSurface = [
  'packages/ipc/src/channels.ts',
  'packages/ipc/src/contracts.ts',
  'packages/ipc/src/rendererIpcContract.ts',
  'packages/core/src/types/index.ts',
  'packages/core/src/chat-stream/index.ts',
  'src/main/chat/ExecutionCoordinator.ts',
  'src/main/chat/Service.ts',
  'src/main/chat/Ipc.ts',
  'src/main/chat/StreamBridge.ts',
  'src/renderer/src/ipc/index.ts',
  'src/renderer/src/i18n/messages/en-US.ts',
  'src/renderer/src/i18n/messages/zh-CN.ts',
]

const removedTokens = [
  'ExecutionDvd',
  'executionDvd',
  'Chat_ListExecutionDvds',
  'Chat_LoadExecutionDvd',
  'velaros-dvd',
]

test('execution DVD recording and replay artifacts stay removed', () => {
  for (const file of removedFiles) {
    assert.equal(existsSync(join(repoRoot, file)), false, `${file} should stay deleted`)
  }

  for (const file of filesWithoutDvdSurface) {
    const content = readFileSync(join(repoRoot, file), 'utf8')
    for (const token of removedTokens) {
      assert.equal(content.includes(token), false, `${file} should not contain ${token}`)
    }
  }
})
