import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatStreamNoticeEvent } from '@velaros/ipc/protocol'

import {
  ConversationScriptNotice,
  type ConversationScriptProjection,
} from '@shared/conversation/ConversationScript'
import { ConversationTextNotice } from '@shared/conversation/ConversationText'
import { ConversationThinkingNotice } from '@shared/conversation/ConversationThinking'
import { ChatStreamEventApplicator } from '@/hooks/chat/runtime/ChatStreamEventApplicator'
import type { ChatStreamingSessionRegistry } from '@/hooks/chat/runtime/hooks/useChatStreaming/types'
import { createDesktopChatStreamPacer } from '@/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamPacer'
import { ChatStreamProjectionCheckpoint } from '@/hooks/chat/runtime/models/ChatStreamProjectionCheckpoint'
import { ChatStreamRevealLedger } from '@/hooks/chat/runtime/models/ChatStreamRevealLedger'
import type { ChatSession } from '@/hooks/chat/runtime/models/chatTypes'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { conversationNoticeText } from '@/hooks/chat/state/stream/chatStreamConversationContentState'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'

const Answer = '你好，这是一段比较长的回答，用来看它是不是一帧一帧地出现在界面上。'

const text = (phase: 'preview' | 'accepted' | 'rejected', body: string): ChatStreamNoticeEvent => ({
  type: 'notice',
  kind: ConversationTextNotice,
  payload: { id: 'conversation:run-1:turn-1', runId: 'run-1', turnId: 'turn-1', phase, text: body },
})

const thinking = (body: string): ChatStreamNoticeEvent => ({
  type: 'notice',
  kind: ConversationThinkingNotice,
  payload: {
    id: 'conversation:thinking:run-1:turn-1',
    runId: 'run-1',
    turnId: 'turn-1',
    phase: 'update',
    text: body,
  },
})

const script: ChatStreamNoticeEvent = {
  type: 'notice',
  kind: ConversationScriptNotice,
  payload: {
    id: 'conversation:script:run-1:turn-1:0',
    kind: 'execute',
    runId: 'run-1',
    turnId: 'turn-1',
    status: 'writing',
    source: '',
    sourceTruncated: false,
    error: null,
    calls: [],
    durationMs: null,
  } satisfies ConversationScriptProjection,
}

type Block = ChatSession['messages'][number]['blocks'][number]

const blocks = (session: ChatSession): Block[] =>
  session.messages.flatMap((message) => message.blocks)
const blockText = (session: ChatSession, type: 'text' | 'thinking'): string => {
  const block = blocks(session).find((item) => item.type === type)
  return block?.type === type ? block.text : ''
}

/** 手动驱动的帧：每一步前进一帧（60Hz），跑完这一帧排上的回调。 */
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
    step: () => {
      time += 1000 / 60
      for (const callback of queue.splice(0)) callback(time)
    },
    idle: () => queue.length === 0,
  }
}

function harness(initial: ChatSession = createSession({ id: 'session-1' })) {
  let session = initial
  const clock = frames()
  const checkpoint = new ChatStreamProjectionCheckpoint()
  const applicator = new ChatStreamEventApplicator({
    clearPendingStreamState: () => undefined,
    finalizePendingStop: () => undefined,
    getPendingStreamState: () => ({ pendingDonePayload: null, pendingStreamEnd: false }),
    isSessionStreaming: () => true,
    locale: 'zh-CN',
    markSessionStreaming: () => undefined,
    updateSession: (_sessionId, update) => {
      session = update(session)
    },
  })
  const registry = { isSessionStreaming: () => true } as unknown as ChatStreamingSessionRegistry
  const pacer = createDesktopChatStreamPacer(
    { applicator, registry },
    {
      checkpointFor: () => checkpoint,
      publishCheckpoint: () => undefined,
      shownText: (_sessionId, event) => conversationNoticeText(session, event),
      timers: clock.timers,
    }
  )
  /** 一帧一帧跑到起搏器空闲，记下每帧之后的会话。 */
  const run = (): ChatSession[] => {
    const seen: ChatSession[] = []
    for (let frame = 0; frame < 2000 && !clock.idle(); frame++) {
      clock.step()
      seen.push(session)
    }
    assert.ok(clock.idle(), '起搏器应当在有限帧内吐完')
    return seen
  }
  return { pacer, checkpoint, run, session: () => session }
}

void test('the answer is revealed a few characters per frame, and the script card waits for it', () => {
  const { pacer, checkpoint, run, session } = harness()
  pacer.enqueueLiveEvent('session-1', 1, text('preview', Answer.slice(0, 5)))
  pacer.enqueueLiveEvent('session-1', 2, text('preview', Answer))
  pacer.enqueueLiveEvent('session-1', 3, script)
  pacer.enqueueLiveEvent('session-1', 4, text('accepted', Answer))
  const seen = run()

  const shown = seen.map((item) => blockText(item, 'text'))
  assert.ok(shown[0]!.length > 0 && shown[0]!.length < 5, `第一帧只出几个字：${shown[0]}`)
  shown.reduce((previous, current) => {
    assert.ok(Answer.startsWith(current) && current.length >= previous.length, '只会越来越长')
    return current
  }, '')
  const cardFrame = seen.findIndex((item) =>
    blocks(item).some((block) => block.type === 'script-execution')
  )
  assert.equal(shown[cardFrame], Answer, '脚本卡在正文揭示完之后才出现')
  const final = blocks(session()).find((block) => block.type === 'text')
  assert.equal(final?.type === 'text' && final.preview, undefined, '接纳后不再是预览')
  assert.equal(checkpoint.snapshot().sequence, 4, '四条快照都揭示完整后才确认到 4')
})

void test('thinking is revealed through the same queue, before the answer of its turn', () => {
  const { pacer, run } = harness()
  pacer.enqueueLiveEvent('session-1', 1, thinking('先想一想这个问题该怎么回答。'))
  pacer.enqueueLiveEvent('session-1', 2, text('preview', Answer))
  const seen = run()
  const firstAnswer = seen.findIndex((item) => blockText(item, 'text').length > 0)
  assert.ok(firstAnswer > 1, '思考先一帧帧出来')
  assert.equal(blockText(seen[firstAnswer]!, 'thinking'), '先想一想这个问题该怎么回答。')
  assert.equal(blockText(seen.at(-1)!, 'text'), Answer)
})

void test('a session that already shows the answer carries on from there instead of starting over', () => {
  const background = applyNoticeToSession(
    createSession({ id: 'session-1' }),
    text('preview', Answer.slice(0, 20))
  )
  const { pacer, run } = harness(background)
  pacer.enqueueLiveEvent('session-1', 7, text('preview', Answer))
  const seen = run()
  for (const item of seen) assert.ok(blockText(item, 'text').length > 20, '不回退到已有的字之前')
  assert.equal(blockText(seen.at(-1)!, 'text'), Answer)
})

void test('stale prefix snapshots never shrink a preview or a thinking block', () => {
  let session = applyNoticeToSession(createSession(), text('preview', Answer))
  session = applyNoticeToSession(session, text('preview', Answer.slice(0, 4)))
  assert.equal(blockText(session, 'text'), Answer)
  session = applyNoticeToSession(session, thinking('想得很长很长'))
  session = applyNoticeToSession(session, thinking('想得'))
  assert.equal(blockText(session, 'thinking'), '想得很长很长')
})

void test('the ledger hands out only new characters and gives back whole snapshots in order', () => {
  const ledger = new ChatStreamRevealLedger(() => undefined)
  assert.equal(ledger.admit('s', 1, text('preview', '一二三')), '一二三')
  assert.equal(ledger.admit('s', 2, text('preview', '一二三四五')), '四五')
  assert.equal(
    ledger.admit('s', 3, text('accepted', '一二三四五')),
    '',
    '接纳时没有多出字，照结构事件排'
  )
  assert.equal(ledger.admit('s', 4, text('preview', '另起一段')), '', '对不上前缀的照结构事件排')
  assert.equal(ledger.admit('s', 5, text('rejected', '')), '')
  assert.equal(ledger.admit('s', 6, script), '')

  const steps = ledger.take('s', 4)
  assert.deepEqual(
    steps.map((step) => [(step.event.payload as { text: string }).text, step.completedSequence]),
    [
      ['一二三', 1],
      ['一二三四', undefined],
    ]
  )
  const last = ledger.take('s', 1)
  assert.deepEqual(
    last.map((step) => step.completedSequence),
    [2]
  )
  assert.deepEqual(ledger.take('s', 1), [])
})
