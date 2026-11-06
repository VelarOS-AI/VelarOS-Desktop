import '@/runtime/conversation/createDesktopConversationLocalization'

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { getChatInlineNoticeMeta, getChatStatusMeta } from '@velaros-ai/ui/conversation'

import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { applyStreamStateToSession } from '@/hooks/chat/state/stream/chatStreamRuntimeState'
import { projectConversationRuntimeForUi } from '@/runtime/conversation/projectProductConversationForUi'

void test('execution and thinking have distinct labels, and accepting a turn does not erase execution', () => {
  let session = createSession({ id: 'phases' })
  session = applyStreamStateToSession(session, { kind: 'phase', teamPhase: 'researching' }).session
  assert.equal(
    getChatStatusMeta(projectConversationRuntimeForUi(session.runtime), 'zh-CN').detail,
    '思考中'
  )
  session = applyStreamStateToSession(session, { kind: 'phase', teamPhase: 'executing' }).session
  session = applyStreamStateToSession(session, { kind: 'turn-end', turn: 1 }).session
  assert.equal(
    getChatStatusMeta(projectConversationRuntimeForUi(session.runtime), 'zh-CN').detail,
    '执行中'
  )
})

void test('recovery attempts replace round labels and clear after an accepted response', () => {
  let session = createSession({ id: 'recovering' })
  session = applyStreamStateToSession(session, { kind: 'turn-start', turn: 1 }).session
  for (const attempt of [1, 2]) {
    session = applyStreamStateToSession(session, {
      kind: 'reconnecting',
      attempt,
      maxAttempts: 5,
    }).session
    const runtime = projectConversationRuntimeForUi(session.runtime)
    assert.equal(runtime.activeTurn, 1)
    assert.match(getChatStatusMeta(runtime, 'zh-CN').detail ?? '', new RegExp(`${attempt}.*5`))
    assert.match(getChatInlineNoticeMeta(runtime, 'zh-CN')?.text ?? '', new RegExp(`${attempt}.*5`))
  }
  session = applyStreamStateToSession(session, { kind: 'turn-end', turn: 3 }).session
  assert.equal(session.runtime.connectionRetryAttempt, null)
  session = applyStreamStateToSession(session, { kind: 'turn-start', turn: 4 }).session
  assert.equal(session.runtime.activeTurn, 4)
  assert.doesNotMatch(
    getChatInlineNoticeMeta(projectConversationRuntimeForUi(session.runtime), 'zh-CN')?.text ?? '',
    /重连/
  )
})

void test('model budget waiting clears network retry state and ends on resume or stop', () => {
  let session = createSession({ id: 'limited' })
  session = applyStreamStateToSession(session, { kind: 'reconnecting', attempt: 3 }).session
  const modelWait = { retryAt: Date.now() + 60000, message: 'task quota wait' }
  session = applyStreamStateToSession(session, {
    kind: 'phase',
    teamPhase: 'requesting-model',
    modelWait,
  }).session
  assert.deepEqual(session.runtime.modelWait, modelWait)
  assert.equal(session.runtime.connectionRetryAttempt, null)
  const resumed = applyStreamStateToSession(session, { kind: 'turn-start', turn: 2 }).session
  assert.equal(resumed.runtime.modelWait, undefined)
  const stopped = applyStreamStateToSession(session, {
    kind: 'aborted',
    message: 'stopped',
  }).session
  assert.equal(stopped.runtime.modelWait, undefined)
  assert.equal(stopped.runtime.lastError, 'stopped')
})
