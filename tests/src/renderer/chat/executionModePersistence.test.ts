import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { StoredChatSession } from '../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  restoreSessionFromDisk,
  serializeSessionForDiskSnapshot,
} from '../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'
import { restoreChatSessionSnapshot } from '../fixtures/chatSessionSnapshot'

function storedSession(executionModes: readonly string[]): StoredChatSession {
  return {
    id: 'session-mode-axis',
    folderId: 'folder-mode-axis',
    title: '模式轴',
    personId: null,
    archivedAt: null,
    titleManuallyEdited: false,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    messages: [],
    workerThreads: [],
    messagePaging: null,
    isMemberPinned: false,
    executionModes,
  } as unknown as StoredChatSession
}

void describe('正式版执行模式持久化', () => {
  void test('恢复目标模式并忽略历史计划开关', () => {
    const restored = restoreSessionFromDisk(storedSession(['goal', 'plan']), {})

    assert.equal(restored.goalMode, true)
    assert.equal('planMode' in restored, false)
  })

  void test('序列化只写规范执行模式数组', () => {
    const restored = restoreSessionFromDisk(storedSession(['plan']), {})
    const written = serializeSessionForDiskSnapshot(restored).session

    assert.deepEqual(written.executionModes, [])
    assert.equal('goalMode' in written, false)
    assert.equal('planMode' in written, false)
  })

  void test('恢复与序列化往返幂等', () => {
    const first = restoreSessionFromDisk(storedSession(['goal']), {})
    const second = restoreChatSessionSnapshot(serializeSessionForDiskSnapshot(first))

    assert.equal(second.goalMode, first.goalMode)
  })
})
