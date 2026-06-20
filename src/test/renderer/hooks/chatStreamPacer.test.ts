/**
 * @test-meta
 * title: 聊天流式起搏器
 * summary: 渲染层 · 钩子模型：单时钟起搏器按 sequence 块级串行地吐文本与结构事件，积压超上限时整批排空。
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
  forcedFlushes: string[]
  setPendingText: (text: string) => void
}

function createHarness(options: { streaming?: () => boolean } = {}): Harness {
  const host = new ManualFrameHost()
  const timers = new TimerScope({ host, name: 'chatStreamPacer.test' })
  const applied: string[] = []
  const emittedText: string[] = []
  const forcedFlushes: string[] = []
  let pendingText = ''

  const pacer = new ChatStreamPacer({
    timers,
    pendingTextLength: () => pendingText.length,
    emitPacedText: (_sessionId, maxChars) => {
      const emit = pendingText.slice(0, Math.max(1, maxChars))
      pendingText = pendingText.slice(emit.length)
      if (emit) emittedText.push(emit)
      return pendingText.length
    },
    flushPendingTextImmediate: (sessionId) => {
      if (pendingText) {
        emittedText.push(pendingText)
        pendingText = ''
      }
      forcedFlushes.push(sessionId)
    },
    applyDeferredLiveEvent: (_sessionId, event) => applied.push(readEventLabel(event)),
    applyImmediateLiveEvent: (_sessionId, event) => applied.push(readEventLabel(event)),
    applyCachedEvent: (_sessionId, event) => applied.push(`cached:${readEventLabel(event)}`),
    isSessionStreaming: () => options.streaming?.() ?? true,
  })

  return {
    host,
    pacer,
    applied,
    emittedText,
    forcedFlushes,
    setPendingText: (text) => {
      pendingText = text
    },
  }
}

test('pacer finishes the pending text block before applying a later-sequence event', () => {
  const h = createHarness()

  h.setPendingText('abc')
  h.pacer.notifyPendingText('session-a', 1)
  h.pacer.enqueueLiveEvent('session-a', 100, createToolEvent('tool-1'))

  // Frame 1: text run drains first (block-serial), event still waiting.
  h.host.runFrame()
  assert.deepEqual(h.emittedText, ['abc'])
  assert.deepEqual(h.applied, [])

  // Frame 2: text done -> event applies.
  h.host.runFrame()
  assert.deepEqual(h.applied, ['tool:tool-1'])
  assert.equal(h.host.frameCount, 0)
})

test('pacer applies an earlier-sequence event before later-sequence text', () => {
  const h = createHarness()

  h.pacer.enqueueLiveEvent('session-a', 1, createToolEvent('tool-1'))
  h.setPendingText('xyz')
  h.pacer.notifyPendingText('session-a', 5)

  // Frame 1: event sequence (1) precedes text head (5) -> event first.
  h.host.runFrame()
  assert.deepEqual(h.applied, ['tool:tool-1'])
  assert.deepEqual(h.emittedText, [])

  // Frame 2: text emits.
  h.host.runFrame()
  assert.deepEqual(h.emittedText, ['xyz'])
})

test('an immediate terminal event flushes text and drains deferred events at once', () => {
  const h = createHarness()

  h.setPendingText('tail')
  h.pacer.notifyPendingText('session-a', 1)
  h.pacer.enqueueLiveEvent('session-a', 2, createToolEvent('tool-1'))
  h.pacer.enqueueLiveEvent('session-a', 3, createDoneEvent())

  // No frame needed: the terminal event drains synchronously.
  assert.deepEqual(h.forcedFlushes, ['session-a'])
  assert.deepEqual(h.emittedText, ['tail'])
  assert.deepEqual(h.applied, ['tool:tool-1', 'state:done'])
  assert.equal(h.host.frameCount, 0)
})

test('pacer applies at most one deferred structural event per frame', () => {
  const h = createHarness()

  h.pacer.enqueueLiveEvent('session-a', 1, createToolEvent('tool-1'))
  h.pacer.enqueueLiveEvent('session-a', 2, createToolEvent('tool-2'))
  h.pacer.enqueueLiveEvent('session-a', 3, createToolEvent('tool-3'))
  h.pacer.enqueueLiveEvent('session-a', 4, createToolEvent('tool-4'))

  h.host.runFrame()
  assert.deepEqual(h.applied, ['tool:tool-1'])

  h.host.runFrame()
  assert.deepEqual(h.applied, ['tool:tool-1', 'tool:tool-2'])
})

test('text backlog hard cap force-drains text without batching structural events', () => {
  const h = createHarness()

  h.setPendingText('x'.repeat(20000))
  h.pacer.notifyPendingText('session-a', 1)
  h.pacer.enqueueLiveEvent('session-a', 2, createToolEvent('tool-1'))

  h.host.runFrame()
  assert.deepEqual(h.forcedFlushes, ['session-a'])
  assert.deepEqual(h.applied, [])
  assert.equal(h.host.frameCount, 1)

  h.host.runFrame()
  assert.deepEqual(h.applied, ['tool:tool-1'])
})

test('shouldApplyStreamEventImmediately flags terminal/blocking events only', () => {
  assert.equal(shouldApplyStreamEventImmediately(createToolEvent('tool-1')), false)
  assert.equal(shouldApplyStreamEventImmediately(createDoneEvent()), true)
  assert.equal(shouldApplyStreamEventImmediately({ type: 'end' }), true)
})
