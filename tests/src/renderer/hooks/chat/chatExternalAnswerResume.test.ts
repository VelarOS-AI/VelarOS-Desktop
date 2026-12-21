import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import type {
  ChatStreamEvent,
  ChatStreamSnapshot,
  InteractionAnswer,
  StreamAwaitingInputPayload,
} from '@velaros/ipc/protocol'

import { ConversationInteractionNotice } from '@shared/conversation/ConversationInteraction'
import { ConversationScriptNotice } from '@shared/conversation/ConversationScript'
import { ConversationTextNotice } from '@shared/conversation/ConversationText'
import {
  replayChatStreamProjectionItem,
  useChatStreamingEventApplicators,
} from '@/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamingEventApplicators'
import { useChatStreamingFinalize } from '@/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamingFinalize'
import { useChatStreamingLifecycle } from '@/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamingLifecycle'
import { createChatStreamEventRouter } from '@/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamingListen'
import { useChatStreamingSessionRegistry } from '@/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamingSessionRegistry'
import { createDesktopChatStreamPacer } from '@/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamPacer'
import { getChatState, setChatState } from '@/hooks/chat/runtime/models/chatStore'
import {
  getChatStreamConsumer,
  getChatStreamIngressOrder,
  getChatStreamProjectionCheckpoint,
} from '@/hooks/chat/runtime/models/chatStreamingStore'
import { ChatStreamProjectionCheckpoint } from '@/hooks/chat/runtime/models/ChatStreamProjectionCheckpoint'
import type { ChatSession } from '@/hooks/chat/runtime/models/chatTypes'
import { createFolder, createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { serializeSessionForDiskSnapshot } from '@/hooks/chat/state/session/chatSessionPersistence'
import { applyStreamStateToSession } from '@/hooks/chat/state/stream/chatStreamRuntimeState'

const RunId = 'run-1'
const Question = '请告诉我一个数字。'
const Answer = '你给的数字是 21，它乘以 2 是 42。'

function card(status: 'pending' | 'answered', answer?: InteractionAnswer): ChatStreamEvent {
  const payload = { id: 'ask-1', runId: RunId, kind: 'input', message: Question, status }
  return {
    type: 'notice',
    kind: ConversationInteractionNotice,
    payload: answer ? { ...payload, answer } : payload,
  }
}

function script(status: 'running' | 'succeeded'): ChatStreamEvent {
  return {
    type: 'notice',
    kind: ConversationScriptNotice,
    payload: {
      id: `conversation:script:${RunId}:turn-1:0`,
      kind: 'execute',
      runId: RunId,
      turnId: 'turn-1',
      status,
      source: `await ask('${Question}')`,
      sourceTruncated: false,
      calls: [],
      error: null,
      durationMs: status === 'running' ? null : 12,
    },
  }
}

const answerText: ChatStreamEvent = {
  type: 'notice',
  kind: ConversationTextNotice,
  payload: {
    id: `conversation:${RunId}:turn-2`,
    runId: RunId,
    turnId: 'turn-2',
    phase: 'accepted',
    text: Answer,
  },
}

const awaitingInputState: StreamAwaitingInputPayload = {
  kind: 'awaiting-input',
  executionId: RunId,
  question: Question,
}
const awaitingInput: ChatStreamEvent = { type: 'state', payload: awaitingInputState }
/** 主进程把 Platform 的 answer 事件投成 phase：回答不论从哪交，流里都先到这一条。 */
const answered: ChatStreamEvent = {
  type: 'state',
  payload: { kind: 'phase', teamPhase: 'executing', interactionResolved: true },
}

const Confirmation = '要删掉 build 目录吗？'

/** 等批准的确认卡：hooks 的 approve 按这张卡的身份交回答。 */
function approval(status: 'pending' | 'answered'): ChatStreamEvent {
  const payload = { id: 'confirm-1', runId: RunId, kind: 'confirm', message: Confirmation, status }
  return {
    type: 'notice',
    kind: ConversationInteractionNotice,
    payload: status === 'answered' ? { ...payload, answer: { approved: true } } : payload,
  }
}

const awaitingConfirmation: ChatStreamEvent = {
  type: 'state',
  payload: {
    kind: 'awaiting-confirmation',
    executionId: RunId,
    confirmationId: 'confirm-1',
    confirmationMessage: Confirmation,
  },
}

/** 手动驱动的帧：一次跑完当前排上的回调。 */
function frames() {
  const queue: FrameRequestCallback[] = []
  let time = 0
  return {
    timers: {
      nextFrame: (callback: FrameRequestCallback) => {
        queue.push(callback)
        return {
          cancel: () => {
            const index = queue.indexOf(callback)
            if (index >= 0) queue.splice(index, 1)
            return index >= 0
          },
        }
      },
    },
    drain: () => {
      for (let frame = 0; frame < 2000 && queue.length > 0; frame++) {
        time += 1000 / 60
        for (const callback of queue.splice(0)) callback(time)
      }
      assert.equal(queue.length, 0, '起搏器应当在有限帧内吐完')
    },
  }
}

/** 真实的登记处、收尾、应用器、起搏器与入口分流接在一起，会话在跑、正被看着。 */
function liveSession(sessionId: string) {
  const session = createSession({ id: sessionId, folderId: `${sessionId}-folder` })
  const folder = {
    ...createFolder({ id: `${sessionId}-folder` }),
    memberSessionIds: [sessionId],
  }
  setChatState({
    folders: [folder],
    sessions: [
      {
        ...session,
        isStreaming: true,
        runtime: { ...session.runtime, status: 'running', lastRunStartedAt: 1 },
      },
    ],
    activeSessionId: session.id,
  })
  getChatStreamConsumer(sessionId).prepareForStreamStart()
  const clock = frames()
  let route: Nullable<ReturnType<typeof createChatStreamEventRouter>> = null
  let recover: Nullable<(snapshot: ChatStreamSnapshot) => void> = null
  let lifecycle: ReturnType<typeof useChatStreamingLifecycle>
  function Capture() {
    const registry = useChatStreamingSessionRegistry()
    const finalize = useChatStreamingFinalize({ registry, locale: 'zh-CN' })
    const { applicator, flushSessionCache, applyStreamSnapshot } = useChatStreamingEventApplicators(
      {
        locale: 'zh-CN',
        registry,
        finalize,
      }
    )
    recover = applyStreamSnapshot
    const pacer = createDesktopChatStreamPacer({ applicator, registry }, { timers: clock.timers })
    lifecycle = useChatStreamingLifecycle({ registry, pacer, flushSessionCache })
    route = createChatStreamEventRouter({ registry, pacer, replayPendingLog: flushSessionCache })
    return null
  }
  renderToString(createElement(Capture))
  let sequence = 0
  return {
    setVisible(visible: boolean): void {
      const state = getChatState()
      const otherSession = createSession({
        id: `${sessionId}-other`,
        folderId: `${sessionId}-other`,
      })
      const other = {
        ...createFolder({ id: `${sessionId}-other` }),
        memberSessionIds: [otherSession.id],
      }
      setChatState({
        ...state,
        sessions: [state.sessions.find((item) => item.id === sessionId)!, otherSession],
        folders: visible ? [folder] : [folder, other],
        activeSessionId: visible ? sessionId : otherSession.id,
      })
    },
    receive(...events: ChatStreamEvent[]): void {
      for (const event of events) {
        const ready = getChatStreamIngressOrder(sessionId).ingest({
          kind: 'event',
          event,
          sequence: ++sequence,
        })
        for (const item of ready)
          if (item.kind === 'event')
            route!({ sourceSessionId: sessionId, event: item.event, sequence: item.sequence })
      }
      clock.drain()
    },
    receiveUnsequenced(event: Extract<ChatStreamEvent, { type: 'error' }>): void {
      route!({ sourceSessionId: sessionId, event })
      clock.drain()
    },
    recover(events: ChatStreamEvent[]): void {
      recover!({
        sourceSessionId: sessionId,
        isStreaming: false,
        items: events.map((event) => ({ kind: 'event', sequence: ++sequence, event })),
      } as ChatStreamSnapshot)
    },
    session: (): ChatSession => getChatState().sessions.find((item) => item.id === sessionId)!,
    startNext: (): void => lifecycle.prepareSessionStreamStart(sessionId),
    flushBeforeExit: (): void => lifecycle.flushAllPendingEvents(),
    streaming: (): boolean => getChatStreamConsumer(sessionId).isActive,
  }
}

for (const visible of [true, false]) {
  void test(`unsequenced storage failure settles the session without acknowledging a missing log entry, visible=${visible}`, () => {
    const sessionId = `storage-failure-${visible}`
    const live = liveSession(sessionId)
    live.setVisible(visible)
    live.receive(answerText)
    live.receiveUnsequenced({
      type: 'error',
      payload: { code: 'STORAGE_WRITE_FAILED', message: 'stream recovery write failed' },
    })
    assert.equal(live.session().runtime.status, 'failed')
    assert.ok(live.session().runtime.lastError)
    assert.equal(live.streaming(), false)
    assert.ok(
      blocks(live.session()).some((block) => block.type === 'text' && block.text === Answer)
    )
    assert.equal(getChatStreamProjectionCheckpoint(sessionId).snapshot().sequence, 1)
  })
}

function blocks(session: ChatSession) {
  return session.messages.flatMap((message) => message.blocks)
}

void test('recovering an older gap restores content without rewinding an already saved terminal phase', () => {
  const checkpoint = new ChatStreamProjectionCheckpoint({
    version: 1,
    sequence: 0,
    appliedSequences: [3],
  })
  const applied: ChatStreamEvent[] = []
  const events: ChatStreamEvent[] = [
    { type: 'state', payload: { kind: 'phase', teamPhase: 'synthesizing' } },
    answerText,
  ]
  events.forEach((event, index) =>
    replayChatStreamProjectionItem({
      sessionId: 'finished-recovery',
      original: { kind: 'event', sequence: index + 1, event },
      checkpoint,
      apply: (_id, item) => {
        if (item.kind === 'event') applied.push(item.event)
      },
      publish: () => {},
    })
  )
  assert.deepEqual(applied, [answerText])
  assert.equal(checkpoint.snapshot().sequence, 3)
})

void test('switching from background to live preserves pending cards before newer events', () => {
  const live = liveSession('background-to-live')
  live.setVisible(false)
  live.receive(script('succeeded'))
  assert.equal(blocks(live.session()).length, 0)
  live.setVisible(true)
  live.receive(answerText)
  assert.ok(blocks(live.session()).some((block) => block.type === 'script-execution'))
  assert.ok(blocks(live.session()).some((block) => block.type === 'text'))
})

void test('a recovered terminal suffix includes the accepted answer already queued in the background', () => {
  const live = liveSession('background-terminal-snapshot')
  live.setVisible(false)
  live.receive(script('succeeded'), answerText)
  assert.equal(blocks(live.session()).length, 0)
  live.recover([{ type: 'state', payload: { kind: 'done' } }, { type: 'end' }])
  const session = live.session()
  assert.deepEqual(
    blocks(session).map((block) => block.type),
    ['script-execution', 'text']
  )
  assert.deepEqual(
    blocks(session)
      .filter((block) => block.type === 'text')
      .map((block) => block.text),
    [Answer]
  )
  assert.equal(session.isStreaming, false)
  assert.equal(session.streamRecoveryCheckpoint?.sequence, 4)
  assert.deepEqual(serializeSessionForDiskSnapshot(session).timeline.messages, session.messages)
})

void test('the next run and window shutdown flush background answers before resetting or saving', () => {
  for (const boundary of ['startNext', 'flushBeforeExit'] as const) {
    const live = liveSession(`background-answer-${boundary}`)
    live.setVisible(false)
    live.receive(answerText)
    live[boundary]()
    const session = live.session()
    assert.equal(session.streamRecoveryCheckpoint?.sequence, 1)
    assert.ok(blocks(session).some((block) => block.type === 'text' && block.text === Answer))
  }
})

void test('a live transport ending without a result shows a recoverable failure', () => {
  const live = liveSession('missing-terminal')
  live.receive(answerText, { type: 'end' })
  assert.equal(live.session().runtime.status, 'failed')
  assert.match(live.session().runtime.lastError ?? '', /尚未收到运行结果/)
  assert.equal(live.streaming(), false)
})

void test('closing a transport while waiting retains the active question', () => {
  const live = liveSession('waiting-eof')
  live.receive(script('running'), card('pending'), awaitingInput, { type: 'end' })
  assert.equal(live.session().runtime.status, 'awaiting-input')
  assert(live.session().runtime.awaitingInputExecutionId)
  assert(live.session().runtime.awaitingInputQuestion)
})

void test('an answer given outside the card resumes the live stream: the card, the script and the reply all land', () => {
  const live = liveSession('external-answer')
  live.receive(script('running'), card('pending'), awaitingInput)
  assert.equal(live.session().runtime.status, 'awaiting-input')
  assert.equal(live.streaming(), false, '等回答时流先停下，输入框交给回答')

  // hooks 的 input 或别的窗口交了回答：渲染层没有经过卡片，只收到主进程接着推来的流
  live.receive(answered, card('answered', { text: '21' }), script('succeeded'))
  assert.equal(live.streaming(), true, '运行接着跑，流重新开了')
  assert.equal(live.session().runtime.status, 'running')
  assert.equal(live.session().isStreaming, true)
  assert.equal(live.session().runtime.awaitingInputQuestion, null)

  live.receive(answerText, { type: 'state', payload: { kind: 'done' } }, { type: 'end' })
  const settled = live.session()
  const shown = blocks(settled)
  const askCard = shown.find((block) => block.type === 'interaction')
  assert.equal(askCard?.type === 'interaction' && askCard.status, 'answered', '卡上写上了回答')
  const scriptCard = shown.find((block) => block.type === 'script-execution')
  assert.equal(scriptCard?.type === 'script-execution' && scriptCard.status, 'succeeded')
  const reply = shown.find((block) => block.type === 'text')
  assert.equal(reply?.type === 'text' && reply.text, Answer, '最后的回答显示出来了')
  assert.equal(settled.runtime.status, 'completed')
  assert.equal(settled.isStreaming, false)
  assert.equal(live.streaming(), false)
})

void test('an approval given outside the card resumes the live stream the same way', () => {
  const live = liveSession('external-approval')
  live.receive(script('running'), approval('pending'), awaitingConfirmation)
  assert.equal(live.session().runtime.status, 'awaiting-confirmation')
  assert.equal(live.session().runtime.awaitingConfirmationId, 'confirm-1')
  assert.equal(live.streaming(), false, '等批准时流先停下')

  // hooks 的 approve：主进程核对卡的身份后直接交给运行，渲染层同样只收到接着推来的流
  live.receive(answered, approval('answered'), script('succeeded'))
  assert.equal(live.streaming(), true, '批准后流重新开了')
  assert.equal(live.session().runtime.status, 'running')
  assert.equal(live.session().isStreaming, true)
  assert.equal(live.session().runtime.awaitingConfirmationId, null)

  live.receive(answerText, { type: 'state', payload: { kind: 'done' } }, { type: 'end' })
  const settled = live.session()
  const shown = blocks(settled)
  const confirmCard = shown.find((block) => block.type === 'interaction')
  assert.equal(
    confirmCard?.type === 'interaction' && confirmCard.status,
    'answered',
    '卡上写上了批准'
  )
  const scriptCard = shown.find((block) => block.type === 'script-execution')
  assert.equal(scriptCard?.type === 'script-execution' && scriptCard.status, 'succeeded')
  const reply = shown.find((block) => block.type === 'text')
  assert.equal(reply?.type === 'text' && reply.text, Answer, '批准之后的回答显示出来了')
  assert.equal(settled.runtime.status, 'completed')
  assert.equal(live.streaming(), false)
})

void test('only a confirmed answer clears a session waiting for input', () => {
  const session = createSession({ id: 'waiting' })
  const waiting = applyStreamStateToSession(
    { ...session, isStreaming: true, runtime: { ...session.runtime, status: 'running' } },
    awaitingInputState
  ).session
  assert.equal(waiting.runtime.status, 'awaiting-input')

  const lateTurnEnd = applyStreamStateToSession(waiting, { kind: 'turn-end', turn: 1 })
  assert.equal(lateTurnEnd.shouldResumeStreaming, undefined, '等回答前那一回合迟到的收尾不算回答')
  assert.equal(lateTurnEnd.session.runtime.status, 'awaiting-input')

  const resumed = applyStreamStateToSession(waiting, {
    kind: 'phase',
    teamPhase: 'executing',
    interactionResolved: true,
  })
  assert.equal(resumed.shouldResumeStreaming, true)
  assert.equal(resumed.session.runtime.status, 'running')
  assert.equal(resumed.session.isStreaming, true)
  assert.equal(resumed.session.runtime.awaitingInputExecutionId, null)

  const running = applyStreamStateToSession(resumed.session, {
    kind: 'phase',
    teamPhase: 'researching',
  })
  assert.equal(running.shouldResumeStreaming, undefined, '已经在跑的会话不再重新开流')
})

void test('model commentary during a pending form remains visible without answering it', () => {
  const live = liveSession('pending-form-commentary')
  live.receive(script('running'), approval('pending'), awaitingConfirmation)
  for (const payload of [
    { kind: 'turn-start', turn: 2 },
    { kind: 'phase', teamPhase: 'synthesizing' },
    { kind: 'phase', teamPhase: 'collecting-context' },
    { kind: 'phase', teamPhase: 'retrying-output' },
    { kind: 'reconnecting', attempt: 1 },
  ] as const) {
    live.receive({ type: 'state', payload })
    assert.equal(live.session().runtime.status, 'awaiting-confirmation')
    assert.equal(live.session().runtime.awaitingConfirmationId, 'confirm-1')
  }
  live.receive(answerText)
  assert.ok(blocks(live.session()).some((block) => block.type === 'text' && block.text === Answer))
  assert.equal(live.session().runtime.status, 'awaiting-confirmation')
  live.receive(answered, approval('answered'))
  assert.equal(live.session().runtime.status, 'running')
  assert.equal(live.session().runtime.awaitingConfirmationId, null)
})

for (const visible of [true, false]) {
  void test(`late changes insert after completion without reopening streaming, visible=${visible}`, () => {
    const live = liveSession(`late-changes-${visible}`)
    live.receive(answerText, { type: 'state', payload: { kind: 'done' } }, { type: 'end' })
    live.setVisible(visible)
    const status = live.session().runtime.status
    live.receive({
      type: 'notice',
      kind: 'conversation-run-changes',
      payload: {
        runId: RunId,
        capturedAt: 123,
        projects: [
          {
            root: '/project',
            omittedFiles: 0,
            error: null,
            files: [
              {
                root: '/project',
                path: 'a.ts',
                status: 'modified',
                additions: 1,
                deletions: 1,
                binary: false,
                patches: [],
                patchOmitted: false,
                statsOmitted: false,
              },
            ],
          },
        ],
      },
    })
    assert.equal(live.session().runtime.status, status)
    assert.equal(live.streaming(), false)
    assert.equal(
      live.session().messages.find((message) => message.runChanges)?.runChanges?.capturedAt,
      123
    )
  })
}

void test('stopped snapshot restores post-run changes without replaying running state', () => {
  const live = liveSession('stopped-snapshot-changes')
  live.receive(answerText, { type: 'state', payload: { kind: 'done' } }, { type: 'end' })
  getChatStreamConsumer('stopped-snapshot-changes').markUserAborted()
  const status = live.session().runtime.status
  live.setVisible(false)
  live.receive(script('running'))
  live.recover([
    { type: 'state', payload: { kind: 'phase', teamPhase: 'executing' } },
    {
      type: 'notice',
      kind: 'conversation-run-changes',
      payload: {
        runId: RunId,
        capturedAt: 456,
        projects: [
          {
            root: '/project',
            omittedFiles: 0,
            error: null,
            files: [
              {
                root: '/project',
                path: 'a.ts',
                status: 'modified',
                additions: 1,
                deletions: 1,
                binary: false,
                patches: [],
                patchOmitted: false,
                statsOmitted: false,
              },
            ],
          },
        ],
      },
    },
  ])
  assert.equal(live.session().runtime.status, status)
  assert.equal(live.streaming(), false)
  assert.ok(!blocks(live.session()).some((block) => block.type === 'script-execution'))
  assert.equal(
    live.session().messages.find((message) => message.runChanges)?.runChanges?.capturedAt,
    456
  )
})
