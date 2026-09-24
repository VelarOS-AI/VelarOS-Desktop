import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { StoredChatSession } from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  restoreSessionFromDisk,
  serializeSessionForDisk,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'

function storedSession(overrides: Partial<StoredChatSession>): StoredChatSession {
  return {
    id: 'session-mode-axis',
    folderId: 'folder-mode-axis',
    title: '模式轴',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    space: 'system',
    messages: [],
    isMemberPinned: false,
    executionModes: [],
    promptFeatures: [],
    ...overrides,
  } as StoredChatSession
}

void describe('正式版执行模式持久化', () => {
  void test('从 executionModes 恢复 renderer 模式布尔', () => {
    const restored = restoreSessionFromDisk(
      storedSession({ executionModes: ['goal', 'plan'], promptFeatures: ['html-artifact'] })
    )

    assert.equal(restored.goalMode, true)
    assert.equal(restored.planMode, true)
    assert.deepEqual(restored.promptFeatures, ['html-artifact', 'widget'])
  })

  void test('序列化只写规范执行模式数组', () => {
    const restored = restoreSessionFromDisk(storedSession({ executionModes: ['plan'] }))
    const written = JSON.parse(serializeSessionForDisk(restored)) as Record<string, unknown>

    assert.deepEqual(written.executionModes, ['plan'])
    assert.equal('goalMode' in written, false)
    assert.equal('planMode' in written, false)
  })

  void test('恢复与序列化往返幂等', () => {
    const first = restoreSessionFromDisk(storedSession({ executionModes: ['plan'] }))
    const second = restoreSessionFromDisk(
      JSON.parse(serializeSessionForDisk(first)) as StoredChatSession
    )

    assert.equal(second.planMode, first.planMode)
    assert.equal(second.goalMode, first.goalMode)
    assert.deepEqual(second.promptFeatures, first.promptFeatures)
  })
})

void test('历史会话迁移丢弃旧模式字段，保存后保持工作区设置', () => {
  const legacy = {
    ...storedSession({ executionModes: ['plan'], promptFeatures: ['html-artifact'] }),
    pureChatMode: true,
  }
  const restored = restoreSessionFromDisk(legacy)
  assert.equal('pureChatMode' in restored, false)
  assert.equal(restored.planMode, true)
  assert.deepEqual(restored.promptFeatures, ['html-artifact', 'widget'])
  const written = JSON.parse(serializeSessionForDisk(restored))
  assert.equal('pureChatMode' in written, false)
  assert.deepEqual(written.executionModes, ['plan'])
})
