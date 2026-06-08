/**
 * @test-meta
 * title: 聊天流式显示队列
 * summary: 渲染层 · 钩子模型：统一调度正文、工具和终止事件的显示节奏。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { TimerScope } from '@velaros/core/utils/TimerScope'

import {
  ChatStreamDisplayQueue,
  shouldApplyStreamEventImmediately,
} from '../../../renderer/src/hooks/chat/runtime/models/chatStreamDisplayQueue'
import type { ChatStreamEvent } from '@velaros/core/types'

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
    payload: {
      toolCallId,
      toolName: 'read_file',
      args: { path: 'src/app.ts' },
    },
  }
}

function createDoneEvent(): ChatStreamEvent {
  return {
    type: 'state',
    payload: {
      kind: 'done',
      message: 'done',
    },
  }
}

function readEventLabel(event: ChatStreamEvent): string {
  if (event.type === 'tool-call') return `tool:${event.payload.toolCallId}`
  if (event.type === 'state') return `state:${event.payload.kind}`
  return event.type
}

test('display queue holds ordered events behind pending text without forcing a full text flush', () => {
  const host = new ManualFrameHost()
  const timers = new TimerScope({
    host,
    name: 'chatStreamDisplayQueue.test',
  })
  let hasPendingText = true
  const applied: string[] = []
  const forcedFlushes: string[] = []
  const scheduledTextFlushes: string[] = []
  const queue = new ChatStreamDisplayQueue({
    timers,
    hasPendingText: () => hasPendingText,
    schedulePendingTextFlush: (sessionId) => scheduledTextFlushes.push(sessionId),
    flushPendingTextDelta: (sessionId, immediate) => {
      if (immediate) forcedFlushes.push(sessionId)
    },
    applyDeferredLiveEvent: (_sessionId, event) => applied.push(readEventLabel(event)),
    applyImmediateLiveEvent: (_sessionId, event) => applied.push(readEventLabel(event)),
    applyCachedEvent: (_sessionId, event) => applied.push(`cached:${readEventLabel(event)}`),
    isSessionStreaming: () => true,
  })

  queue.enqueueLiveEvent('session-a', createToolEvent('tool-1'))

  assert.deepEqual(applied, [])
  assert.deepEqual(forcedFlushes, [])
  assert.deepEqual(scheduledTextFlushes, ['session-a'])
  assert.equal(host.frameCount, 1)

  host.runFrame()

  assert.deepEqual(applied, [])
  assert.deepEqual(forcedFlushes, [])
  assert.equal(host.frameCount, 1)

  hasPendingText = false
  host.runFrame()

  assert.deepEqual(applied, ['tool:tool-1'])
  assert.deepEqual(forcedFlushes, [])
  assert.equal(host.frameCount, 0)
})

test('display queue drains older deferred events before applying an immediate terminal event', () => {
  const host = new ManualFrameHost()
  const timers = new TimerScope({
    host,
    name: 'chatStreamDisplayQueue.immediate.test',
  })
  const applied: string[] = []
  const forcedFlushes: string[] = []
  const queue = new ChatStreamDisplayQueue({
    timers,
    hasPendingText: () => true,
    schedulePendingTextFlush: () => {},
    flushPendingTextDelta: (sessionId, immediate) => {
      if (immediate) forcedFlushes.push(sessionId)
    },
    applyDeferredLiveEvent: (_sessionId, event) => applied.push(readEventLabel(event)),
    applyImmediateLiveEvent: (_sessionId, event) => applied.push(readEventLabel(event)),
    applyCachedEvent: (_sessionId, event) => applied.push(`cached:${readEventLabel(event)}`),
    isSessionStreaming: () => true,
  })

  queue.enqueueLiveEvent('session-a', createToolEvent('tool-1'))
  queue.enqueueLiveEvent('session-a', createDoneEvent())

  assert.deepEqual(forcedFlushes, ['session-a'])
  assert.deepEqual(applied, ['tool:tool-1', 'state:done'])
  assert.equal(host.frameCount, 0)
})

test('display queue applies only a bounded number of events per frame', () => {
  const host = new ManualFrameHost()
  const timers = new TimerScope({
    host,
    name: 'chatStreamDisplayQueue.budget.test',
  })
  const applied: string[] = []
  const queue = new ChatStreamDisplayQueue({
    timers,
    maxEventsPerFrame: 2,
    hasPendingText: () => false,
    schedulePendingTextFlush: () => {},
    flushPendingTextDelta: () => {},
    applyDeferredLiveEvent: (_sessionId, event) => applied.push(readEventLabel(event)),
    applyImmediateLiveEvent: (_sessionId, event) => applied.push(readEventLabel(event)),
    applyCachedEvent: (_sessionId, event) => applied.push(`cached:${readEventLabel(event)}`),
    isSessionStreaming: () => true,
  })

  queue.enqueueLiveEvent('session-a', createToolEvent('tool-1'))
  queue.enqueueLiveEvent('session-a', createToolEvent('tool-2'))
  queue.enqueueLiveEvent('session-a', createToolEvent('tool-3'))

  host.runFrame()

  assert.deepEqual(applied, ['tool:tool-1', 'tool:tool-2'])
  assert.equal(host.frameCount, 1)

  host.runFrame()

  assert.deepEqual(applied, ['tool:tool-1', 'tool:tool-2', 'tool:tool-3'])
  assert.equal(host.frameCount, 0)
})

test('display queue classifies terminal stream events as immediate', () => {
  assert.equal(shouldApplyStreamEventImmediately(createToolEvent('tool-1')), false)
  assert.equal(shouldApplyStreamEventImmediately(createDoneEvent()), true)
  assert.equal(shouldApplyStreamEventImmediately({ type: 'end' }), true)
  assert.equal(
    shouldApplyStreamEventImmediately({
      type: 'debug',
      payload: {
        kind: 'turn-context',
        turn: 1,
        roleId: 'chat',
        roleLabel: 'Chat',
        roleDescription: '',
        workflowType: 'chat',
        roleExpectedOutput: 'conversation',
        roleSkillMarkdown: '',
        roleRouteNote: '',
        roleRuntimeModel: null,
        systemPrompt: 'system',
        devEnvironmentContext: null,
        stableCutoff: 0,
        promptSegments: [],
        skippedPromptSegments: [],
        recalledMemories: [],
        messages: [],
        allowedTools: [],
        enabledToolCategories: [],
      },
    }),
    true
  )
  assert.equal(
    shouldApplyStreamEventImmediately({
      type: 'state',
      payload: {
        kind: 'awaiting-input',
        executionId: 'exec-1',
        question: 'Need input?',
      },
    }),
    true
  )
})

test('display queue applies cached fallback for deferred events after streaming stops', () => {
  const host = new ManualFrameHost()
  const timers = new TimerScope({
    host,
    name: 'chatStreamDisplayQueue.cached-fallback.test',
  })
  const applied: string[] = []
  let isStreaming = true
  const queue = new ChatStreamDisplayQueue({
    timers,
    hasPendingText: () => false,
    schedulePendingTextFlush: () => {},
    flushPendingTextDelta: () => {},
    applyDeferredLiveEvent: (_sessionId, event) => applied.push(readEventLabel(event)),
    applyImmediateLiveEvent: (_sessionId, event) => applied.push(readEventLabel(event)),
    applyCachedEvent: (_sessionId, event) => applied.push(`cached:${readEventLabel(event)}`),
    isSessionStreaming: () => isStreaming,
  })

  queue.enqueueLiveEvent('session-a', createToolEvent('tool-1'))
  isStreaming = false
  host.runFrame()

  assert.deepEqual(applied, ['cached:tool:tool-1'])
})
