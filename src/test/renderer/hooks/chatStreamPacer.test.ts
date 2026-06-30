/**
 * @test-meta
 * title: 聊天流式起搏器
 * summary: 渲染层 · 钩子模型：起搏器把交错到达的思考/工具/正文归并成块 FIFO，块级串行渲染，超上限整批排空。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatStreamEvent } from '@velaros/core/types'
import { TimerScope } from '@velaros/core/utils/TimerScope'

import {
  ChatStreamPacer,
  shouldApplyStreamEventImmediately,
} from '../../../renderer/src/hooks/chat/runtime/models/chatStreamPacer'

class ManualFrameHost {
  private nextHandle = 1
  private readonly frames = new Map<number, FrameRequestCallback>()

  public readonly timeouts = new Map<number, () => void>()

  public requestAnimationFrame = (callback: FrameRequestCallback): number => {
    const handle = this.nextHandle
    this.nextHandle += 1
    this.frames.set(handle, callback)
    return handle
  }

  public cancelAnimationFrame = (handle: number): void => {
    this.frames.delete(handle)
  }

  public setTimeout = (callback: () => void): number => {
    const handle = this.nextHandle
    this.nextHandle += 1
    this.timeouts.set(handle, callback)
    return handle
  }

  public clearTimeout = (handle: number): void => {
    this.timeouts.delete(handle)
  }

  public setInterval = (callback: () => void): number => this.setTimeout(callback)
  public clearInterval = (handle: number): void => {
    this.clearTimeout(handle)
  }

  public get frameCount(): number {
    return this.frames.size
  }

  public runFrame(): void {
    const callbacks = [...this.frames.values()]
    this.frames.clear()
    callbacks.forEach((callback) => callback(Date.now()))
  }
}

function createToolEvent(toolCallId: string): ChatStreamEvent {
  return {
    type: 'tool-call',
    payload: { toolCallId, toolName: 'read_file', args: { path: 'src/app.ts' } },
  }
}

function createReasoningEvent(id: string, text: string): ChatStreamEvent {
  return { type: 'reasoning', payload: { id, text } }
}

function createDoneEvent(): ChatStreamEvent {
  return { type: 'state', payload: { kind: 'done', message: 'done' } }
}

function readEventLabel(event: ChatStreamEvent): string {
  if (event.type === 'tool-call') return `tool:${event.payload.toolCallId}`
  if (event.type === 'state') return `state:${event.payload.kind}`
  return event.type
}

interface Harness {
  host: ManualFrameHost
  pacer: ChatStreamPacer
  applied: string[]
  emittedText: string[]
  emittedReasoning: string[]
}

function createHarness(options: { streaming?: () => boolean } = {}): Harness {
  const host = new ManualFrameHost()
  const timers = new TimerScope({ host, name: 'chatStreamPacer.test' })
  const applied: string[] = []
  const emittedText: string[] = []
  const emittedReasoning: string[] = []

  const pacer = new ChatStreamPacer({
    timers,
    applyTextChunk: (_sessionId, text) => emittedText.push(text),
    applyDeferredLiveEvent: (_sessionId, event) => {
      if (event.type === 'reasoning') emittedReasoning.push(event.payload.text)
      else applied.push(readEventLabel(event))
    },
    applyImmediateLiveEvent: (_sessionId, event) => applied.push(readEventLabel(event)),
    applyCachedEvent: (_sessionId, event) => applied.push(`cached:${readEventLabel(event)}`),
    isSessionStreaming: () => options.streaming?.() ?? true,
  })

  return { host, pacer, applied, emittedText, emittedReasoning }
}

test('reasoning applies immediately without gating the following tool', () => {
  const h = createHarness()
  const thinking = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

  // reasoning 不进 FIFO、不独占节流：登记即应用，无需排帧。
  h.pacer.enqueueLiveEvent('s', 1, createReasoningEvent('A', thinking))
  assert.deepEqual(h.emittedReasoning, [thinking])

  // 工具不再被思考压住：下一帧即应用（与思考并行渲染）。
  h.pacer.enqueueLiveEvent('s', 2, createToolEvent('tool-1'))
  h.host.runFrame()
  assert.deepEqual(h.applied, ['tool:tool-1'])
})

test('reasoning merges by id (dedup) and applies immediately; text and tool pace after', () => {
  const h = createHarness()

  h.pacer.enqueueLiveEvent('s', 1, createReasoningEvent('A', 'abcdefghijklmnop'))
  h.pacer.enqueueText('s', 2, 'visible text')
  h.pacer.enqueueLiveEvent('s', 3, createToolEvent('tool-1'))
  h.pacer.enqueueLiveEvent('s', 4, createReasoningEvent('A', 'abcdefghijklmnopQRST'))

  // reasoning 立即应用，按 id 去重只补增量 'QRST'。
  assert.deepEqual(h.emittedReasoning, ['abcdefghijklmnop', 'QRST'])

  // text/tool 不再被思考压住，按序逐帧吐。
  h.host.runFrame()
  assert.deepEqual(h.emittedText, ['visible text'])
  assert.deepEqual(h.applied, [])

  h.host.runFrame()
  assert.deepEqual(h.applied, ['tool:tool-1'])
})

test('multiple reasoning ids all apply immediately; later text and tool still pace in order', () => {
  const h = createHarness()

  h.pacer.enqueueLiveEvent('s', 1, createReasoningEvent('A', 'abcdefghijklmnop'))
  h.pacer.enqueueText('s', 2, 'txt')
  h.pacer.enqueueLiveEvent('s', 3, createReasoningEvent('B', 'qrstuvwxyz123456'))
  h.pacer.enqueueLiveEvent('s', 4, createToolEvent('tool-1'))

  // 两个 reasoning id 都立即应用。
  assert.deepEqual(h.emittedReasoning, ['abcdefghijklmnop', 'qrstuvwxyz123456'])

  h.host.runFrame()
  assert.deepEqual(h.emittedText, ['txt'])
  assert.deepEqual(h.applied, [])

  h.host.runFrame()
  assert.deepEqual(h.applied, ['tool:tool-1'])
})

test('streams the active (last) block live without waiting for a seal', () => {
  const h = createHarness()

  h.pacer.enqueueText('s', 1, 'abcdefghijklmnopqrstuvwxyz0123456789')

  // 活跃（未封口）块也立即开始吐字（live），不等 seal；逐帧吐完全部内容。
  h.host.runFrame()
  assert.ok(h.emittedText.join('').length > 0)

  let frames = 0
  while (h.host.frameCount > 0 && frames < 50) {
    h.host.runFrame()
    frames += 1
  }
  assert.equal(h.emittedText.join(''), 'abcdefghijklmnopqrstuvwxyz0123456789')
})

test('applies at most one structural block-changing event per frame', () => {
  const h = createHarness()

  h.pacer.enqueueLiveEvent('s', 1, createToolEvent('tool-1'))
  h.pacer.enqueueLiveEvent('s', 2, createToolEvent('tool-2'))
  h.pacer.enqueueLiveEvent('s', 3, createToolEvent('tool-3'))

  h.host.runFrame()
  assert.deepEqual(h.applied, ['tool:tool-1'])
  h.host.runFrame()
  assert.deepEqual(h.applied, ['tool:tool-1', 'tool:tool-2'])
  h.host.runFrame()
  assert.deepEqual(h.applied, ['tool:tool-1', 'tool:tool-2', 'tool:tool-3'])
})

test('a clean terminal smooth-drains the backlog over frames then finalizes', () => {
  const h = createHarness()

  h.pacer.enqueueLiveEvent('s', 1, createReasoningEvent('A', 'think'))
  h.pacer.enqueueText('s', 2, 'txt')
  h.pacer.enqueueLiveEvent('s', 3, createToolEvent('tool-1'))
  h.pacer.enqueueLiveEvent('s', 4, createDoneEvent())

  // reasoning 立即；done 不再强排空，挂起待积压吐完。
  assert.deepEqual(h.emittedReasoning, ['think'])
  assert.deepEqual(h.emittedText, [])
  assert.deepEqual(h.applied, [])

  // 逐帧平滑吐完 text → tool，最后才 finalize（done），正文不再一次性闪现。
  let frames = 0
  while (h.host.frameCount > 0 && frames < 50) {
    h.host.runFrame()
    frames += 1
  }
  assert.equal(h.emittedText.join(''), 'txt')
  assert.deepEqual(h.applied, ['tool:tool-1', 'state:done'])
})

test('smooth-drains backend done and transport end as an ordered terminal pair', () => {
  const h = createHarness()

  h.pacer.enqueueText('s', 1, 'txt')
  h.pacer.enqueueLiveEvent('s', 2, createDoneEvent())
  h.pacer.enqueueLiveEvent('s', 3, { type: 'end' })

  let frames = 0
  while (h.host.frameCount > 0 && frames < 50) {
    h.host.runFrame()
    frames += 1
  }

  assert.equal(h.emittedText.join(''), 'txt')
  assert.deepEqual(h.applied, ['state:done', 'end'])
})

test('force-drains a pathologically large text backlog in one frame during live streaming', () => {
  const h = createHarness()

  // 直播中（未收尾）文本积压超 hardCap（病态级，>10 万字）→ 整批排空，避免无界滞后。
  // 正常长度回答不会触达此阈值，始终逐帧平滑吐字。
  h.pacer.enqueueText('s', 1, 'x'.repeat(120000))
  h.pacer.enqueueLiveEvent('s', 2, createToolEvent('tool-1'))

  h.host.runFrame()
  assert.equal(h.emittedText.join('').length, 120000)
  assert.deepEqual(h.applied, ['tool:tool-1'])
  assert.equal(h.host.frameCount, 0)
})

test('smooth-drains a large text backlog over frames when finalizing (no flash)', () => {
  const h = createHarness()

  // 超 hardCap 的正文 + done：收尾时不再整批排空，按 maxChars 上限逐帧吐完再 finalize。
  h.pacer.enqueueText('s', 1, 'x'.repeat(20000))
  h.pacer.enqueueLiveEvent('s', 2, createDoneEvent())

  // 第一帧只吐 maxChars 上限，不会一次性 20000 全出。
  h.host.runFrame()
  assert.ok(h.emittedText.join('').length > 0)
  assert.ok(h.emittedText.join('').length < 20000)
  assert.deepEqual(h.applied, [])

  let frames = 0
  while (h.host.frameCount > 0 && frames < 1000) {
    h.host.runFrame()
    frames += 1
  }
  assert.equal(h.emittedText.join('').length, 20000)
  assert.deepEqual(h.applied, ['state:done'])
})

test('flushImmediate commits all buffered blocks synchronously', () => {
  const h = createHarness()

  h.pacer.enqueueLiveEvent('s', 1, createReasoningEvent('A', 'think'))
  h.pacer.enqueueText('s', 2, 'tail')
  h.pacer.flushImmediate('s')

  assert.deepEqual(h.emittedReasoning, ['think'])
  assert.deepEqual(h.emittedText, ['tail'])
  assert.equal(h.host.frameCount, 0)
})

test('orders FIFO blocks by sequence even when channels deliver out of order', () => {
  const h = createHarness()

  // Tool (seq 2) arrives on its channel before the text (seq 1) that precedes it.
  h.pacer.enqueueLiveEvent('s', 2, createToolEvent('tool-1'))
  h.pacer.enqueueText('s', 1, 'txt')

  // Text (seq 1) must render before the tool (seq 2) despite arriving later.
  h.host.runFrame()
  assert.deepEqual(h.emittedText, ['txt'])
  assert.deepEqual(h.applied, [])

  h.host.runFrame()
  assert.deepEqual(h.applied, ['tool:tool-1'])
})

test('shouldApplyStreamEventImmediately flags terminal/blocking events only', () => {
  assert.equal(shouldApplyStreamEventImmediately(createToolEvent('tool-1')), false)
  assert.equal(shouldApplyStreamEventImmediately(createDoneEvent()), false)
  assert.equal(shouldApplyStreamEventImmediately({ type: 'end' }), true)
})
