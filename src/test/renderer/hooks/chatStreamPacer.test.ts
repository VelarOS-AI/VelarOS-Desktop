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

test('gates a sealed thinking block fully before applying the next block', () => {
  const h = createHarness()
  const thinking = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const firstChunk = thinking.slice(0, 61)
  const secondChunk = thinking.slice(61)

  h.pacer.enqueueLiveEvent('s', 1, createReasoningEvent('A', thinking))
  h.pacer.enqueueLiveEvent('s', 2, createToolEvent('tool-1'))

  // Frame 1: thinking is the sealed front block; emit its first budget, tool held.
  h.host.runFrame()
  assert.deepEqual(h.emittedReasoning, [firstChunk])
  assert.deepEqual(h.applied, [])

  // Frame 2: finish thinking; tool still held this frame.
  h.host.runFrame()
  assert.deepEqual(h.emittedReasoning, [firstChunk, secondChunk])
  assert.deepEqual(h.applied, [])

  // Frame 3: thinking sealed + drained -> tool finally applies.
  h.host.runFrame()
  assert.deepEqual(h.applied, ['tool:tool-1'])
})

test('merges reasoning by id across intervening text and tool events before rendering followers', () => {
  const h = createHarness()

  h.pacer.enqueueLiveEvent('s', 1, createReasoningEvent('A', 'abcdefghijklmnop'))
  h.pacer.enqueueText('s', 2, 'visible text')
  h.pacer.enqueueLiveEvent('s', 3, createToolEvent('tool-1'))
  h.pacer.enqueueLiveEvent('s', 4, createReasoningEvent('A', 'abcdefghijklmnopQRST'))

  h.host.runFrame()
  assert.deepEqual(h.emittedReasoning, ['abcdefghijklmnopQRST'])
  assert.deepEqual(h.emittedText, [])
  assert.deepEqual(h.applied, [])

  h.host.runFrame()
  assert.deepEqual(h.emittedText, ['visible text'])
  assert.deepEqual(h.applied, [])

  h.host.runFrame()
  assert.deepEqual(h.applied, ['tool:tool-1'])
})

test('keeps later text and tool events queued until all earlier reasoning ids drain', () => {
  const h = createHarness()

  h.pacer.enqueueLiveEvent('s', 1, createReasoningEvent('A', 'abcdefghijklmnop'))
  h.pacer.enqueueText('s', 2, 'txt')
  h.pacer.enqueueLiveEvent('s', 3, createReasoningEvent('B', 'qrstuvwxyz123456'))
  h.pacer.enqueueLiveEvent('s', 4, createToolEvent('tool-1'))

  h.host.runFrame()
  assert.deepEqual(h.emittedReasoning, ['abcdefghijklmnop'])
  assert.deepEqual(h.emittedText, [])
  assert.deepEqual(h.applied, [])

  h.host.runFrame()
  assert.deepEqual(h.emittedReasoning, ['abcdefghijklmnop', 'qrstuvwxyz123456'])
  assert.deepEqual(h.emittedText, [])
  assert.deepEqual(h.applied, [])

  h.host.runFrame()
  assert.deepEqual(h.emittedText, ['txt'])
  assert.deepEqual(h.applied, [])

  h.host.runFrame()
  assert.deepEqual(h.applied, ['tool:tool-1'])
})

test('streams the active (last) block live without waiting for a seal', () => {
  const h = createHarness()

  h.pacer.enqueueText('s', 1, 'abcdefghijklmnopqrstuvwxyz0123456789')
  h.host.runFrame()

  assert.deepEqual(h.emittedText, ['abcdefghijklmnopqrstuvwxyz0123456789'])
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

test('an immediate terminal event flushes buffered blocks in order then applies', () => {
  const h = createHarness()

  h.pacer.enqueueLiveEvent('s', 1, createReasoningEvent('A', 'think'))
  h.pacer.enqueueText('s', 2, 'txt')
  h.pacer.enqueueLiveEvent('s', 3, createToolEvent('tool-1'))
  h.pacer.enqueueLiveEvent('s', 4, createDoneEvent())

  // Terminal drains synchronously, in block order.
  assert.deepEqual(h.emittedReasoning, ['think'])
  assert.deepEqual(h.emittedText, ['txt'])
  assert.deepEqual(h.applied, ['tool:tool-1', 'state:done'])
  assert.equal(h.host.frameCount, 0)
})

test('force-drains a large backlog in one frame in block order', () => {
  const h = createHarness()

  h.pacer.enqueueLiveEvent('s', 1, createReasoningEvent('A', 'x'.repeat(20000)))
  h.pacer.enqueueLiveEvent('s', 2, createToolEvent('tool-1'))

  h.host.runFrame()
  assert.equal(h.emittedReasoning.length, 1)
  assert.equal(h.emittedReasoning[0].length, 20000)
  assert.deepEqual(h.applied, ['tool:tool-1'])
  assert.equal(h.host.frameCount, 0)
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

test('orders blocks by sequence even when channels deliver out of order', () => {
  const h = createHarness()

  // Text delta (seq 2) arrives on its channel before the reasoning event (seq 1)
  // that precedes it on the other channel.
  h.pacer.enqueueText('s', 2, 'txt')
  h.pacer.enqueueLiveEvent('s', 1, createReasoningEvent('A', 'think'))

  // Reasoning (seq 1) must render before text (seq 2) despite arriving later.
  h.host.runFrame() // emit reasoning 'think' (front by sequence)
  assert.deepEqual(h.emittedReasoning, ['think'])
  assert.deepEqual(h.emittedText, [])

  h.host.runFrame()
  assert.deepEqual(h.emittedText, ['txt'])
})

test('shouldApplyStreamEventImmediately flags terminal/blocking events only', () => {
  assert.equal(shouldApplyStreamEventImmediately(createToolEvent('tool-1')), false)
  assert.equal(shouldApplyStreamEventImmediately(createDoneEvent()), true)
  assert.equal(shouldApplyStreamEventImmediately({ type: 'end' }), true)
})
