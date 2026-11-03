import assert from 'node:assert/strict'
import { test } from 'node:test'

import { isChatSessionBusy } from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatRuntimeLifecycle'
import type {
  ChatMessage,
  ChatSession,
  StoredChatSession,
} from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  applyGuidanceAcceptedToSession,
  applyOptimisticUserMessageToSession,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatExecutionActions'
import { createSession } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDisk,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'
import { isCurrentPreparedSubmission } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSubmissionLifecycle.pure'
import {
  beginChatStop,
  settleChatStop,
} from '../../../../../src/renderer/src/hooks/chat/state/stream/chatStopSettlement.pure'
import {
  applyStreamEndToSession,
  applyStreamStateToSession,
} from '../../../../../src/renderer/src/hooks/chat/state/stream/chatStreamRuntimeState'
import { projectProductConversationMessageForUi } from '../../../../../src/renderer/src/runtime/conversation/projectProductConversationForUi'
import { projectConversationMessageRunMarkerForUi } from '../../../../../src/renderer/src/runtime/conversation/projectProductConversationForUi'

void test('delivery verification stays distinct from completion through stream, disk and localized UI', () => {
  for (const verified of [false, true]) {
    let session = running()
    session = applyStreamStateToSession(session, {
      kind: 'verification',
      completed: true,
      verified,
      checks: verified ? [{ label: 'API and example', status: 'passed', complete: true }] : [],
    }).session
    session = applyStreamStateToSession(session, { kind: 'done' }).session
    const reopened = restoreSessionFromDisk(JSON.parse(serializeSessionForDisk(session)))
    const marker = reopened.messageRunMarkers.at(-1)!
    assert.equal(marker.verification?.verified, verified)
    assert.equal(marker.status, 'completed')
    assert.match(
      projectConversationMessageRunMarkerForUi(marker, 'en-US').detail!,
      verified ? /verification passed/ : /verification pending/
    )
    assert.match(
      projectConversationMessageRunMarkerForUi(marker, 'zh-CN').detail!,
      verified ? /验收通过/ : /尚未独立验收/
    )
  }
})

void test('incomplete delivery lists failed requirements and has a useful fallback when checks are absent', () => {
  for (const checks of [
    [],
    [{ label: 'Runnable example', status: 'unknown' as const, complete: false }],
  ]) {
    let session = applyStreamStateToSession(running(), {
      kind: 'verification',
      completed: false,
      verified: false,
      checks,
    }).session
    session = applyStreamStateToSession(session, {
      kind: 'error',
      message: 'Completion check failed',
    }).session
    const restored = restoreSessionFromDisk(JSON.parse(serializeSessionForDisk(session)))
    const detail = projectConversationMessageRunMarkerForUi(
      restored.messageRunMarkers.at(-1)!,
      'en-US'
    ).detail!
    assert.match(detail, checks.length ? /Runnable example/ : /still pending/)
    assert.doesNotMatch(detail, /Delivered/)
  }
})

function message(id: string, role: 'assistant' | 'user' = 'user'): ChatMessage {
  return { id, role, blocks: [{ type: 'text', text: id }], timestamp: 2 }
}
function running(): ChatSession {
  const session = createSession()
  return {
    ...session,
    messages: [message('request'), message('result', 'assistant')],
    isStreaming: true,
    runtime: { ...session.runtime, status: 'running' as const, activeTurn: 1, lastRunStartedAt: 1 },
  }
}

void test('transport EOF without a terminal result fails visibly and never proves completion', () => {
  const closed = applyStreamEndToSession(running(), 'The stream ended before a result arrived.')
  assert.equal(closed.runtime.status, 'failed')
  assert.equal(closed.isStreaming, false)
  assert.equal(closed.runtime.lastError, 'The stream ended before a result arrived.')
  assert.equal(closed.messageRunMarkers.at(-1)?.status, 'failed')
})

void test('transport EOF preserves explicit terminal results and pending interactions', () => {
  for (const payload of [
    { kind: 'done' },
    { kind: 'error', message: 'provider failure' },
    { kind: 'aborted', message: 'stopped' },
  ] as const) {
    const terminal = applyStreamStateToSession(running(), payload).session
    const closed = applyStreamEndToSession(terminal, 'unexpected end')
    assert.equal(closed.runtime.status, terminal.runtime.status)
    assert.deepEqual(closed.messageRunMarkers, terminal.messageRunMarkers)
    assert.equal(closed.runtime.lastError, terminal.runtime.lastError)
  }
  const active = running()
  const waiting = {
    ...active,
    runtime: {
      ...active.runtime,
      status: 'awaiting-input' as const,
      awaitingInputExecutionId: 'ask',
      awaitingInputQuestion: 'Choose a target',
    },
  }
  const closed = applyStreamEndToSession(waiting, 'unexpected end')
  assert.equal(closed.runtime.status, 'awaiting-input')
  assert.equal(closed.runtime.awaitingInputExecutionId, 'ask')
  assert.equal(closed.runtime.awaitingInputQuestion, 'Choose a target')
  assert.equal(closed.runtime.lastRunFinishedAt, waiting.runtime.lastRunFinishedAt)
})

void test('EOF while stopping retains the cancellation barrier and cannot create success', () => {
  const closed = applyStreamEndToSession(beginChatStop(running()), 'unexpected end')
  assert.equal(closed.runtime.status, 'stopping')
  assert.equal(settleChatStop(closed, { aborted: false }, 'stopped').runtime.status, 'failed')
  assert.equal(settleChatStop(closed, { aborted: true }, 'stopped').runtime.status, 'aborted')
})

void test('a terminal frame during stop cannot release busy state before the cancellation receipt', () => {
  const stopping = beginChatStop(running())
  const frame = applyStreamStateToSession(stopping, { kind: 'aborted', message: 'stopped' })
  assert.equal(frame.session.runtime.status, 'stopping')
  assert.equal(frame.shouldStopStreaming, false)
  assert.equal(isChatSessionBusy(frame.session), true)
  const settled = settleChatStop(frame.session, { aborted: true }, 'stopped')
  assert.equal(settled.runtime.status, 'aborted')
  assert.equal(isChatSessionBusy(settled), false)
  assert.deepEqual(settled.messages[1]?.blocks, [{ type: 'text', text: 'result' }])
})

void test('accepted guidance is adopted only after its matching runtime receipt', () => {
  const accepted = applyGuidanceAcceptedToSession(running(), message('guidance'))
  assert.equal(accepted.messages.at(-1)?.guidanceStatus, 'accepted')
  const applied = applyStreamStateToSession(accepted, {
    kind: 'input-applied',
    inputId: 'guidance',
  }).session
  assert.equal(applied.messages.at(-1)?.guidanceStatus, 'applied')
  assert.equal(
    projectProductConversationMessageForUi(applied.messages.at(-1)!).guidanceStatus,
    'applied'
  )
})

void test('the input that starts a run is not labelled as adopted guidance', () => {
  const session = running()
  const request = { ...session.messages[0]!, conversationKind: 'turn-input' as const }
  const started = { ...session, messages: [request, ...session.messages.slice(1)] }
  const applied = applyStreamStateToSession(started, {
    kind: 'input-applied',
    inputId: 'request',
  }).session
  assert.equal(applied.messages[0]?.guidanceStatus, undefined)
  assert.deepEqual(applied.runtime.unmatchedAppliedInputIds ?? [], [])
})

void test('adoption arriving before acceptance is retained and consumed exactly once by message identity', () => {
  const early = applyStreamStateToSession(running(), {
    kind: 'input-applied',
    inputId: 'guidance',
  }).session
  const accepted = applyGuidanceAcceptedToSession(early, message('guidance'))
  assert.equal(accepted.messages.at(-1)?.guidanceStatus, 'applied')
  assert.deepEqual(accepted.runtime.unmatchedAppliedInputIds, [])
  assert.equal(applyGuidanceAcceptedToSession(accepted, message('guidance')).messages.length, 3)
})

void test('cancel retains unconsumed guidance and handles a late acceptance without reviving it', () => {
  const session = applyGuidanceAcceptedToSession(running(), message('accepted'))
  const stopped = settleChatStop(
    beginChatStop(session),
    { aborted: true, retainedInputIds: ['accepted', 'late'] },
    'stopped'
  )
  assert.equal(stopped.messages.at(-1)?.guidanceStatus, 'paused')
  const late = applyGuidanceAcceptedToSession(stopped, message('late'))
  assert.equal(late.messages.at(-1)?.guidanceStatus, 'paused')
  assert.deepEqual(late.runtime.unmatchedPausedInputIds, [])
  assert.equal(late.runtime.status, 'aborted')
})

void test('normal ending records the goal status the run left without proving completion', () => {
  const done = applyStreamStateToSession(running(), { kind: 'done', goalStatus: 'active' }).session
  assert.equal(done.runtime.status, 'completed')
  assert.equal(done.runtime.goalStatus, 'active')
  assert.equal(done.messageRunMarkers.at(-1)?.goalStatus, 'active')
  const restored = restoreSessionFromDisk(
    JSON.parse(serializeSessionForDisk(done)) as StoredChatSession
  )
  assert.equal(restored.messageRunMarkers.at(-1)?.goalStatus, 'active')
  assert.equal(restored.runtime.goalStatus, 'active')
})

void test('natural completion racing with stop preserves its actual outcome when no execution remained to abort', () => {
  const done = applyStreamStateToSession(beginChatStop(running()), {
    kind: 'done',
    goalStatus: 'active',
  }).session
  assert.equal(done.runtime.status, 'stopping')
  const receipt = settleChatStop(done, { aborted: false }, 'stopped')
  assert.equal(receipt.runtime.status, 'completed')
  assert.equal(receipt.messageRunMarkers.at(-1)?.status, 'completed')
  assert.equal(receipt.messageRunMarkers.at(-1)?.goalStatus, 'active')
})

void test('restart preserves adopted and paused inputs and does not restore an unconfirmed run as idle', () => {
  const accepted = applyGuidanceAcceptedToSession(running(), message('pending'))
  const applied = applyStreamStateToSession(
    applyGuidanceAcceptedToSession(accepted, message('applied')),
    { kind: 'input-applied', inputId: 'applied' }
  ).session
  const restored = restoreSessionFromDisk(
    JSON.parse(serializeSessionForDisk(beginChatStop(applied))) as StoredChatSession
  )
  assert.equal(restored.runtime.status, 'failed')
  assert.equal(restored.messages.find((entry) => entry.id === 'pending')?.guidanceStatus, 'paused')
  assert.equal(restored.messages.find((entry) => entry.id === 'applied')?.guidanceStatus, 'applied')
  assert.equal(restored.isStreaming, false)
})

void test('cancel receipt pauses the retained input while preserving applied guidance', () => {
  const pending = applyGuidanceAcceptedToSession(running(), message('pending'))
  const applied = applyStreamStateToSession(
    applyGuidanceAcceptedToSession(pending, message('applied')),
    { kind: 'input-applied', inputId: 'applied' }
  ).session
  const stopped = settleChatStop(
    beginChatStop(applied),
    { aborted: true, retainedInputIds: ['pending'] },
    'stopped'
  )
  assert.equal(stopped.messages.find((entry) => entry.id === 'pending')?.guidanceStatus, 'paused')
  assert.equal(stopped.messages.find((entry) => entry.id === 'applied')?.guidanceStatus, 'applied')
})

void test('stop during preparation prevents a late launch without cancelling the next generation', async () => {
  let session = applyOptimisticUserMessageToSession(createSession(), message('preparing-first'))
  let release!: () => void
  const readiness = new Promise<void>((resolve) => {
    release = resolve
  })
  let launched = false
  const prepared = (async () => {
    await readiness
    if (isCurrentPreparedSubmission(session, 'preparing-first')) launched = true
  })()
  session = beginChatStop(session)
  assert.equal(isCurrentPreparedSubmission(session, 'preparing-first'), false)
  session = settleChatStop(session, { aborted: false }, 'stopped before launch')
  assert.equal(session.runtime.status, 'aborted')
  assert.equal(session.messages.at(-1)?.guidanceStatus, 'paused')
  session = applyOptimisticUserMessageToSession(session, message('preparing-second'))
  release()
  await prepared
  assert.equal(launched, false)
  assert.equal(isCurrentPreparedSubmission(session, 'preparing-second'), true)
})

void test('an unconfirmed stop request still prevents its prepared draft from starting later', () => {
  const stopped = beginChatStop(
    applyOptimisticUserMessageToSession(createSession(), message('prepared'))
  )
  const retryable = { ...stopped, runtime: { ...stopped.runtime, status: 'running' as const } }
  assert.equal(isCurrentPreparedSubmission(retryable, 'prepared'), false)
})

void test('late abort after completion preserves the result through disk restart', () => {
  const done = applyStreamStateToSession(running(), { kind: 'done' }).session
  const late = applyStreamStateToSession(done, {
    kind: 'aborted',
    message: '用户停止了运行。',
  }).session
  assert.deepEqual(late.messageRunMarkers, done.messageRunMarkers)
  assert.equal(late.runtime.status, 'completed')
  const reopened = restoreSessionFromDisk(JSON.parse(serializeSessionForDisk(late)))
  assert.equal(reopened.runtime.status, 'completed')
  assert.equal(reopened.messageRunMarkers.at(-1)?.status, 'completed')
})

void test('stopping before the next assistant output never rewrites the previous run marker', () => {
  const done = applyStreamStateToSession(running(), { kind: 'done' }).session
  const next = applyOptimisticUserMessageToSession(done, {
    ...message('next-request'),
    conversationKind: 'turn-input',
  })
  for (const aborted of [false, true]) {
    const stopped = settleChatStop(beginChatStop(next), { aborted }, 'stopped')
    assert.deepEqual(stopped.messageRunMarkers, done.messageRunMarkers)
    const restored = restoreSessionFromDisk(JSON.parse(serializeSessionForDisk(stopped)))
    assert.deepEqual(restored.messageRunMarkers, JSON.parse(JSON.stringify(done.messageRunMarkers)))
  }
})
