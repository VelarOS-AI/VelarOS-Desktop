import assert from 'node:assert/strict'
import { test } from 'node:test'

import { getChatInlineNoticeMeta, getChatStatusMeta } from '@velaros-ai/ui/conversation'

import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { applyStreamStateToSession } from '@/hooks/chat/state/stream/chatStreamRuntimeState'
import { projectConversationRuntimeForUi } from '@/runtime/conversation/projectProductConversationForUi'

import { desktopConversationTranslator } from '../../i18n/conversationTranslator.fixture'

void test('execution and thinking have distinct labels, and accepting a turn does not erase execution', () => {
  let session = createSession({ id: 'phases' })
  session = applyStreamStateToSession(session, { kind: 'phase', teamPhase: 'researching' }).session
  assert.equal(
    getChatStatusMeta(
      projectConversationRuntimeForUi(session.runtime),
      'zh-CN',
      desktopConversationTranslator
    ).detail,
    '思考中'
  )
  session = applyStreamStateToSession(session, { kind: 'phase', teamPhase: 'executing' }).session
  session = applyStreamStateToSession(session, { kind: 'turn-end', turn: 1 }).session
  assert.equal(
    getChatStatusMeta(
      projectConversationRuntimeForUi(session.runtime),
      'zh-CN',
      desktopConversationTranslator
    ).detail,
    '执行中'
  )
})

void test('context compression and output retries replace stale connection progress', () => {
  let session = createSession({ id: 'compression' })
  session = applyStreamStateToSession(session, { kind: 'reconnecting', attempt: 1 }).session
  for (const [teamPhase, detail] of [
    ['collecting-context', '正在压缩上下文'],
    ['retrying-output', '正在调整输出长度并重试'],
    ['researching', '思考中'],
  ] as const) {
    session = applyStreamStateToSession(session, { kind: 'phase', teamPhase }).session
    const runtime = projectConversationRuntimeForUi(session.runtime)
    assert.equal(runtime.connectionRetryAttempt, null)
    assert.equal(getChatStatusMeta(runtime, 'zh-CN', desktopConversationTranslator).detail, detail)
  }
})

void test('recovery attempts replace round labels and clear after an accepted response', () => {
  let session = createSession({ id: 'recovering' })
  session = applyStreamStateToSession(session, { kind: 'turn-start', turn: 1 }).session
  for (const attempt of [1, 2, 3, 4, 5]) {
    const event = {
      kind: 'reconnecting',
      attempt,
      maxAttempts: 5,
      retry: { at: 15000, rateLimited: true },
    } as const
    session = applyStreamStateToSession(session, event).session
    session = applyStreamStateToSession(session, event).session
    const retries = session.trace.filter((item) => item.kind === 'reconnecting')
    assert.equal(retries.length, attempt)
    assert.deepEqual(retries.at(-1)?.reconnect, { attempt, maxAttempts: 5, retry: event.retry })
    const runtime = projectConversationRuntimeForUi(session.runtime)
    assert.equal(runtime.activeTurn, 1)
    assert.deepEqual(session.runtime.connectionRetry, { at: 15000, rateLimited: true })
    assert.match(
      getChatStatusMeta(runtime, 'zh-CN', desktopConversationTranslator).detail ?? '',
      new RegExp(`${attempt}.*5`)
    )
    assert.match(
      getChatInlineNoticeMeta(runtime, 'zh-CN', {}, desktopConversationTranslator)?.text ?? '',
      new RegExp(`${attempt}.*5`)
    )
  }
  session = applyStreamStateToSession(session, { kind: 'turn-end', turn: 3 }).session
  assert.equal(session.runtime.connectionRetryAttempt, null)
  assert.equal(session.runtime.connectionRetry, null)
  session = applyStreamStateToSession(session, { kind: 'turn-start', turn: 4 }).session
  assert.equal(session.runtime.activeTurn, 4)
  assert.doesNotMatch(
    getChatInlineNoticeMeta(
      projectConversationRuntimeForUi(session.runtime),
      'zh-CN',
      {},
      desktopConversationTranslator
    )?.text ?? '',
    /重连/
  )
})
