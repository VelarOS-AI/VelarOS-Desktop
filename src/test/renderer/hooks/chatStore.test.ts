/**
 * @test-meta
 * title: Chat store 状态不变式
 * summary: 渲染层 · 状态：chatStore 的占位会话不变式、占位实体化、排队投递与只读 stateRef。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { beforeEach, test } from 'bun:test'

import {
  chatStateRef,
  chatStore,
  clearQueuedChatSubmissionsForSession,
  enqueueDeferredChatSubmission,
  getChatState,
  getCurrentChatSession,
  resetChatStoreForTesting,
  setChatState,
  updateChatSession,
} from '@hooks/chat/runtime/models/chatStore'
import type { QueuedChatSubmission } from '@hooks/chat/runtime/models/chatTypes'

beforeEach(() => {
  resetChatStoreForTesting()
})

test('空状态维持占位会话不变式：folders 为空 ⇔ placeholder 存在', () => {
  const initial = chatStore.getState()
  assert.equal(initial.chat.folders.length, 0)
  assert.ok(initial.placeholder)
  assert.equal(getCurrentChatSession().id, initial.placeholder!.session.id)
})

test('向占位会话写入即实体化为真实对话并清空 placeholder', () => {
  const placeholder = chatStore.getState().placeholder!
  updateChatSession(placeholder.session.id, (session) => ({
    ...session,
    title: '实体化后的会话',
  }))

  const next = chatStore.getState()
  assert.equal(next.chat.folders.length, 1)
  assert.equal(next.chat.activeFolderId, placeholder.folder.id)
  assert.equal(next.chat.sessions[0]!.title, '实体化后的会话')
  assert.equal(next.placeholder, null)
})

test('删空全部会话后重新生成全新占位（不复用已实体化的 id）', () => {
  const first = chatStore.getState().placeholder!
  updateChatSession(first.session.id, (session) => session)
  assert.equal(chatStore.getState().placeholder, null)

  setChatState({ folders: [], sessions: [], activeFolderId: '' })
  const second = chatStore.getState().placeholder
  assert.ok(second)
  assert.notEqual(second!.session.id, first.session.id)
})

test('未命中任何会话且非占位 id 的更新是 no-op', () => {
  const before = chatStore.getState()
  updateChatSession('session-not-exists', (session) => ({ ...session, title: '不应生效' }))
  assert.equal(chatStore.getState(), before)
})

test('排队投递按会话分组入队与清空', () => {
  const queued = {
    id: 'queued-1',
    sessionId: 'session-a',
    message: { id: 'msg-1' },
    submission: {},
  } as unknown as QueuedChatSubmission
  enqueueDeferredChatSubmission(queued)
  assert.equal(chatStore.getState().queuedSubmissionsBySession['session-a']!.length, 1)

  // 清空不存在的会话是 no-op（保持引用不变），清空存在的会话移除分组。
  const before = chatStore.getState().queuedSubmissionsBySession
  clearQueuedChatSubmissionsForSession('session-b')
  assert.equal(chatStore.getState().queuedSubmissionsBySession, before)
  clearQueuedChatSubmissionsForSession('session-a')
  assert.equal(chatStore.getState().queuedSubmissionsBySession['session-a'], undefined)
})

test('chatStateRef 是最新值的只读视图', () => {
  assert.equal(chatStateRef.current, getChatState())
  const placeholder = chatStore.getState().placeholder!
  updateChatSession(placeholder.session.id, (session) => session)
  assert.equal(chatStateRef.current, getChatState())
  assert.throws(() => {
    chatStateRef.current = getChatState()
  })
})
