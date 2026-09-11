import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ChatStreamEvent } from '@velaros-ai/agent/protocol'

import { createDesktopChatStreamPacer } from '../../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamPacer'
import { replayChatStreamProjectionItem } from '../../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamingEventApplicators'
import { ChatStreamProjectionCheckpoint } from '../../../../../../src/renderer/src/hooks/chat/runtime/models/ChatStreamProjectionCheckpoint'
import type { ChatSession } from '../../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import { createSession } from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  applyReasoningDeltaToSession,
  getReasoningAppendText,
} from '../../../../../../src/renderer/src/hooks/chat/state/stream/chatStreamTextState'

/** 基础速度 96 字/秒，8ms 一帧的额度不到一个字：逐帧最多吐 1 个字。 */
const FrameIntervalMs = 8
const SessionId = 'reasoning'

function reasoning(id: string, text: string): ChatStreamEvent {
  return { type: 'reasoning', payload: { id, text } }
}

/** 真实 Desktop 起搏器 + 真实状态层，帧由测试手动推进。 */
function createReasoningProjection() {
  let session: ChatSession = createSession({ id: SessionId })
  let now = 0
  const checkpoint = new ChatStreamProjectionCheckpoint()
  const frames: Array<{ callback: FrameRequestCallback; cancelled: boolean }> = []
  const slices: string[] = []
  const apply = (_sessionId: string, event: ChatStreamEvent): void => {
    if (event.type !== 'reasoning') return
    slices.push(event.payload.text)
    session = applyReasoningDeltaToSession(session, event.payload)
  }
  const pacer = createDesktopChatStreamPacer(
    {
      applicator: { applyLive: apply, applyDeferredLive: apply, applyCached: apply } as never,
      registry: { isSessionStreaming: () => true } as never,
      typing: { applyTextChunk: () => undefined, appendPendingText: () => undefined } as never,
    },
    {
      checkpointFor: () => checkpoint,
      publishCheckpoint: () => undefined,
      timers: {
        nextFrame(callback) {
          const entry = { callback, cancelled: false }
          frames.push(entry)
          return {
            cancel: () => {
              entry.cancelled = true
              return true
            },
          }
        },
      },
    }
  )
  const step = (): void => {
    now += FrameIntervalMs
    for (const entry of frames.splice(0)) if (!entry.cancelled) entry.callback(now)
  }
  return {
    pacer,
    checkpoint,
    slices,
    apply,
    step,
    runAll: (): void => {
      for (let frame = 0; frame < 5_000 && frames.some((entry) => !entry.cancelled); frame += 1)
        step()
    },
    thinkingTexts: (): string[] =>
      session.messages.flatMap((message) =>
        message.blocks.flatMap((block) => (block.type === 'thinking' ? [block.text] : []))
      ),
  }
}

void describe('Desktop paced reasoning', () => {
  void test('typing thinking one character per frame keeps repeated letters and digits', () => {
    const projection = createReasoningProjection()
    const deltas = ['wel', 'l"', '12', '00']
    deltas.forEach((text, index) => {
      projection.pacer.enqueueLiveEvent(SessionId, index + 1, reasoning('0', text))
      projection.step()
      projection.step()
    })
    projection.runAll()

    assert.ok(
      projection.slices.every((slice) => slice.length === 1),
      projection.slices.join('|')
    )
    assert.deepEqual(projection.thinkingTexts(), ['well"1200'])
  })

  void test('a cumulative snapshot of the same thinking only adds what is new', () => {
    const projection = createReasoningProjection()
    projection.pacer.enqueueLiveEvent(SessionId, 1, reasoning('0', 'Let me'))
    projection.pacer.enqueueLiveEvent(SessionId, 2, reasoning('0', 'Let me think'))
    projection.runAll()

    assert.deepEqual(projection.thinkingTexts(), ['Let me think'])
  })

  void test('the dedupe only recognises cumulative snapshots and never trims an overlap', () => {
    assert.equal(getReasoningAppendText('wel', 'l"'), 'l"')
    assert.equal(getReasoningAppendText('120', '0'), '0')
    assert.equal(getReasoningAppendText('abc', 'c'), 'c')
    assert.equal(getReasoningAppendText('Let me', 'Let me think'), ' think')
    assert.equal(getReasoningAppendText('', 'first'), 'first')
  })

  void test('replaying a half-shown thinking event appends only the unseen suffix', () => {
    const projection = createReasoningProjection()
    const text = 'ab11cd00'.repeat(4)
    projection.pacer.enqueueLiveEvent(SessionId, 1, reasoning('0', text))
    for (let frame = 0; frame < 6; frame += 1) projection.step()
    const [shown = ''] = projection.thinkingTexts()
    assert.ok(shown.length > 0 && shown.length < text.length, shown)
    // 模拟 renderer 退出：只剩已投影的部分和检查点，剩下的由快照回放补齐。
    projection.pacer.clearSession(SessionId)

    replayChatStreamProjectionItem({
      sessionId: SessionId,
      original: { kind: 'event', sequence: 1, event: reasoning('0', text) },
      checkpoint: projection.checkpoint,
      apply: (sessionId, item) => {
        if (item.kind === 'event') projection.apply(sessionId, item.event)
      },
      publish: () => undefined,
    })

    assert.deepEqual(projection.thinkingTexts(), [text])
    assert.equal(projection.checkpoint.snapshot().sequence, 1)
  })
})
