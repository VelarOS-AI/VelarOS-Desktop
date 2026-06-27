/**
 * @test-meta
 * title: chat-stream 模块
 * summary: 共享 · SessionLog / Consumer / Protocol 契约测试。
 * area: shared
 */
import '../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  ChatStreamConsumer,
  chatStreamProtocol,
  ChatStreamSessionLog,
  createChatStreamScopeKey,
  readChatStreamSourceSessionId,
  readChatStreamWorkspaceContextId,
} from '@velaros/core/chat-stream'
import type { ChatStreamEvent, StreamStatePayload } from '@velaros/core/types'
import {
  ALL_STREAM_RUNTIME_STATE_KINDS,
  ChatRuntimeEvents,
} from '@velaros/core/types/chatRuntime'

const serializeError = (payload: Extract<StreamStatePayload, { kind: 'error' }>) => ({
  code: payload.code ?? 'UNKNOWN',
  message: payload.message,
  ...(payload.context ? { context: payload.context } : {}),
})

// ─── Scope key ────────────────────────────────────────────────────────────────

test('scope key round-trips session id and workspace context id', () => {
  const scopeKey = createChatStreamScopeKey('session-1', 'ctx-A')
  assert.equal(readChatStreamSourceSessionId(scopeKey), 'session-1')
  assert.equal(readChatStreamWorkspaceContextId(scopeKey), 'ctx-A')
})

test('scope key without workspace context parses to null context', () => {
  const scopeKey = createChatStreamScopeKey('session-1')
  assert.equal(readChatStreamSourceSessionId(scopeKey), 'session-1')
  assert.equal(readChatStreamWorkspaceContextId(scopeKey), null)
})

test('scope key blank workspace context is treated as no context', () => {
  const scopeKey = createChatStreamScopeKey('session-1', '   ')
  assert.equal(scopeKey, 'session-1')
  assert.equal(readChatStreamWorkspaceContextId(scopeKey), null)
})

// ─── Consumer sequence gap（两通道竞态防尾部丢失）───────────────────────────────

test('consumer reports no gap when terminal sequence immediately follows applied delta', () => {
  const consumer = new ChatStreamConsumer('session-gap-1')
  consumer.prepareForStreamStart()
  consumer.acceptAppliedSequence(1)
  consumer.acceptAppliedSequence(2)
  // 已应用到 2；终止事件序号 3（紧跟），无缺口。
  assert.equal(consumer.hasSequenceGapBefore(3), false)
})

test('consumer reports a gap when a trailing delta has not been applied before terminal', () => {
  const consumer = new ChatStreamConsumer('session-gap-2')
  consumer.prepareForStreamStart()
  consumer.acceptAppliedSequence(1)
  // delta 2 仍在途，appliedSequence=1；终止事件序号 3 之前有缺口（2 未到）。
  assert.equal(consumer.hasSequenceGapBefore(3), true)

  // 尾部 delta 2 补齐后，缺口闭合。
  consumer.acceptAppliedSequence(2)
  assert.equal(consumer.hasSequenceGapBefore(3), false)
})

test('consumer treats non-finite terminal sequence as no gap', () => {
  const consumer = new ChatStreamConsumer('session-gap-3')
  consumer.prepareForStreamStart()
  assert.equal(consumer.hasSequenceGapBefore(undefined), false)
})

// ─── Protocol ───────────────────────────────────────────────────────────────

test('protocol registry covers every runtime state kind', () => {
  assert.deepEqual([...chatStreamProtocol.allRuntimeKinds].sort(), [
    ...ALL_STREAM_RUNTIME_STATE_KINDS,
  ].sort())
})

test('protocol treats terminal envelope and runtime states consistently', () => {
  assert.equal(chatStreamProtocol.isTerminalEvent({ type: 'end' }), true)
  assert.equal(chatStreamProtocol.isCloseMarkerEvent({ type: 'end' }), true)
  assert.equal(
    chatStreamProtocol.isTerminalEvent({ type: 'state', payload: { kind: 'done' } }),
    true
  )
})

test('protocol maps terminal runtime kinds to execution actions', () => {
  assert.equal(chatStreamProtocol.resolveExecutionAction('done'), 'complete')
  assert.equal(chatStreamProtocol.resolveExecutionAction('aborted'), 'abort')
  assert.equal(chatStreamProtocol.resolveExecutionAction('error'), 'fail')
})

// ─── SessionLog (main) ──────────────────────────────────────────────────────

test('session log appends with monotonic sequence and closes on terminal event', () => {
  const log = new ChatStreamSessionLog('session-1')
  assert.equal(log.appendDelta('hi').sequence, 1)
  assert.equal(log.isOpen, true)

  log.appendEvent({ type: 'state', payload: { kind: 'done' } })
  assert.equal(log.isOpen, false)
})

test('session log restart keeps sequence cursor and clears entries', () => {
  const log = new ChatStreamSessionLog('session-1')
  log.appendDelta('a')
  log.restart()

  assert.equal(log.latestSequence, 1)
  assert.equal(log.snapshot().items.length, 0)
})

// ─── Consumer (renderer) ────────────────────────────────────────────────────

test('consumer idle phase is not active', () => {
  const consumer = new ChatStreamConsumer('session-1', { initialPhase: 'idle' })
  assert.equal(consumer.isActive, false)
})

test('consumer activate resumes without clearing sequence cursor', () => {
  const consumer = new ChatStreamConsumer('session-1', { initialPhase: 'idle' })
  consumer.acceptAppliedSequence(5)
  consumer.activate()

  assert.equal(consumer.isActive, true)
  assert.equal(consumer.latestAppliedSequence, 5)
})

test('consumer marks user abort as terminal and blocks recovery', () => {
  const consumer = new ChatStreamConsumer('session-1', { initialPhase: 'streaming' })
  consumer.markUserAborted()

  assert.equal(consumer.isActive, false)
  assert.equal(consumer.wasUserAborted, true)
  assert.equal(consumer.mayRecoverFromDisconnect, false)
})

test('consumer preserves user abort when markTerminal is called afterward', () => {
  const consumer = new ChatStreamConsumer('session-1', { initialPhase: 'streaming' })
  consumer.markUserAborted()
  consumer.markTerminal('completed')

  assert.equal(consumer.wasUserAborted, true)
  assert.equal(consumer.mayRecoverFromDisconnect, false)
})

test('consumer clears user abort on prepareForStreamStart', () => {
  const consumer = new ChatStreamConsumer('session-1')
  consumer.markUserAborted()
  consumer.prepareForStreamStart()

  assert.equal(consumer.wasUserAborted, false)
  assert.equal(consumer.isActive, true)
  assert.equal(consumer.mayRecoverFromDisconnect, true)
})

test('consumer marks terminal when enqueueing terminal pending event', () => {
  const consumer = new ChatStreamConsumer('session-1')
  consumer.enqueuePendingEvent(1, { type: 'end' })
  assert.equal(consumer.isActive, false)
})

// ─── Bridge materialization ─────────────────────────────────────────────────

test('protocol materialization matches terminal registry for every runtime kind', () => {
  const minimalPayloadByKind: Record<StreamStatePayload['kind'], StreamStatePayload> = {
    phase: { kind: 'phase', teamPhase: 'planning' },
    'context-compaction': {
      kind: 'context-compaction',
      turn: 1,
      estimatedTokensBefore: 1,
      estimatedTokensAfter: 1,
      percentBefore: 1,
      percentAfter: 1,
      removedMessages: 0,
      passes: 1,
      targetPercent: 1,
    },
    'usage-telemetry': ChatRuntimeEvents.usageTelemetry({
      turn: 1,
      model: 'gpt-test',
      inputTokens: 1,
      outputTokens: 1,
      totalTokens: 2,
      reasoningTokens: null,
      source: 'local-estimate',
      confidence: 'low',
    }),
    'context-usage-estimate': ChatRuntimeEvents.contextUsageEstimate({
      turn: 1,
      model: 'gpt-test',
      source: 'provider-request-compiler',
      pressureKind: 'none',
      ledger: [],
      estimatedTokens: 1,
      estimatedChars: 1,
      contextWindow: 1,
      usableContextWindow: 1,
      reservedOutputTokens: 0,
      tokenPercent: 1,
      payloadPercent: 1,
      percent: 1,
    }),
    'turn-start': { kind: 'turn-start', turn: 1 },
    'turn-end': { kind: 'turn-end', turn: 1 },
    reconnecting: { kind: 'reconnecting', attempt: 1 },
    'retrying-turn': { kind: 'retrying-turn', turn: 1, attempt: 1 },
    done: { kind: 'done' },
    aborted: { kind: 'aborted', message: 'stopped' },
    error: { kind: 'error', message: 'failed' },
    'awaiting-confirmation': {
      kind: 'awaiting-confirmation',
      executionId: 'exec-1',
      confirmationMessage: 'confirm',
    },
    'awaiting-input': {
      kind: 'awaiting-input',
      executionId: 'exec-1',
      question: 'why?',
    },
  }

  for (const kind of ALL_STREAM_RUNTIME_STATE_KINDS) {
    const payload = minimalPayloadByKind[kind]
    const events = chatStreamProtocol.materializeRuntimeEvents(payload, serializeError)
    const terminal = chatStreamProtocol.isTerminalRuntimeKind(kind)

    const hasTerminalEnvelope = events.some((event) => chatStreamProtocol.isTerminalEvent(event))
    if (terminal) {
      assert.ok(hasTerminalEnvelope)
      assert.ok(events.some((event) => event.type === 'end'))
    } else {
      assert.equal(hasTerminalEnvelope, false)
      assert.deepEqual(events, [{ type: 'state', payload } satisfies ChatStreamEvent])
    }
  }
})

test('bridgeAgentEvent derives observability for aborted and error runtime', () => {
  const serializeError = (payload: { message: string; code?: string }) => ({
    code: payload.code ?? 'UNKNOWN',
    message: payload.message,
  })

  const aborted = chatStreamProtocol.bridgeAgentEvent(
    {
      type: 'runtime',
      payload: { kind: 'aborted', message: 'stopped', executionId: 'exec-1' },
    },
    { toSerializedError: serializeError }
  )
  assert.equal(aborted.observability.length, 1)
  assert.equal(aborted.observability[0]?.level, 'info')
  assert.equal(aborted.observability[0]?.message, 'stream aborted')

  const failed = chatStreamProtocol.bridgeAgentEvent(
    {
      type: 'runtime',
      payload: { kind: 'error', message: 'failed', code: 'UNKNOWN' },
    },
    { toSerializedError: serializeError }
  )
  assert.equal(failed.observability.length, 1)
  assert.equal(failed.observability[0]?.level, 'error')
  assert.equal(failed.observability[0]?.message, 'stream failed')
})

test('bridgeAgentEvent preserves stream error context for diagnostics', () => {
  const failed = chatStreamProtocol.bridgeAgentEvent(
    {
      type: 'runtime',
      payload: {
        kind: 'error',
        message: 'failed',
        code: 'MODEL_STREAM_INTERRUPTED',
        context: {
          source: 'stream-tool-input',
          pendingToolInputs: [{ id: 'tool-1', toolName: 'read_file', inputChars: 42 }],
        },
      },
    },
    { toSerializedError: serializeError }
  )

  const errorEvent = failed.outputs[0]?.kind === 'events' ? failed.outputs[0].events[0] : null

  assert.equal(errorEvent?.type, 'error')
  assert.deepEqual(errorEvent?.payload.context, {
    source: 'stream-tool-input',
    pendingToolInputs: [{ id: 'tool-1', toolName: 'read_file', inputChars: 42 }],
  })
  assert.deepEqual(failed.observability[0]?.context.errorContext, {
    source: 'stream-tool-input',
    pendingToolInputs: [{ id: 'tool-1', toolName: 'read_file', inputChars: 42 }],
  })
})

test('bridgeAgentEvent maps tool progress into chat stream progress events', () => {
  const output = chatStreamProtocol.bridgeAgentEvent(
    {
      type: 'tool-progress',
      toolCallId: 'tool-1',
      chunk: 'line 1',
      timestamp: 123,
    },
    { toSerializedError: serializeError }
  )

  assert.deepEqual(output, {
    outputs: [
      {
        kind: 'events',
        events: [
          {
            type: 'tool-progress',
            payload: {
              toolCallId: 'tool-1',
              chunk: 'line 1',
              timestamp: 123,
            },
          },
        ],
      },
    ],
    observability: [],
  })
})

test('bridgeAgentEvent maps tool metadata into chat stream metadata events', () => {
  const output = chatStreamProtocol.bridgeAgentEvent(
    {
      type: 'tool-metadata',
      toolCallId: 'tool-1',
      title: 'Reading package manifest',
      metadata: { path: 'package.json' },
      timestamp: 123,
    },
    { toSerializedError: serializeError }
  )

  assert.deepEqual(output, {
    outputs: [
      {
        kind: 'events',
        events: [
          {
            type: 'tool-metadata',
            payload: {
              toolCallId: 'tool-1',
              title: 'Reading package manifest',
              metadata: { path: 'package.json' },
              timestamp: 123,
            },
          },
        ],
      },
    ],
    observability: [],
  })
})

test('protocol error runtime materializes error envelope', () => {
  const events = chatStreamProtocol.materializeRuntimeEvents(
    { kind: 'error', message: 'failed', code: 'UNKNOWN' },
    serializeError
  )

  assert.deepEqual(events, [
    { type: 'error', payload: { code: 'UNKNOWN', message: 'failed' } },
    { type: 'end' },
  ])
})
