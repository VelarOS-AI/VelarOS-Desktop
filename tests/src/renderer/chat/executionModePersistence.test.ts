import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { StoredChatSession } from '../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  restoreSessionFromDisk,
  serializeSessionForDiskSnapshot,
} from '../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'
import { restoreChatSessionSnapshot } from '../fixtures/chatSessionSnapshot'

function storedSession(overrides: Partial<StoredChatSession>): StoredChatSession {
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
    executionModes: [],
    ...overrides,
  } as StoredChatSession
}

void describe('正式版执行模式持久化', () => {
  void test('从 executionModes 恢复 renderer 模式布尔', () => {
    const restored = restoreSessionFromDisk(storedSession({ executionModes: ['goal', 'plan'] }), {})

    assert.equal(restored.goalMode, true)
    assert.equal(restored.planMode, true)
  })

  void test('序列化只写规范执行模式数组', () => {
    const restored = restoreSessionFromDisk(storedSession({ executionModes: ['plan'] }), {})
    const written = serializeSessionForDiskSnapshot(restored).session

    assert.deepEqual(written.executionModes, ['plan'])
    assert.equal('goalMode' in written, false)
    assert.equal('planMode' in written, false)
  })

  void test('恢复与序列化往返幂等', () => {
    const first = restoreSessionFromDisk(storedSession({ executionModes: ['plan'] }), {})
    const second = restoreChatSessionSnapshot(serializeSessionForDiskSnapshot(first))

    assert.equal(second.planMode, first.planMode)
    assert.equal(second.goalMode, first.goalMode)
  })
})
