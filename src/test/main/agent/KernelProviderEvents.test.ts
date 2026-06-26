/**
 * @test-meta
 * title: Kernel Provider Events
 * summary: 主进程 · 智能体：验证 provider-neutral turn event reducer 的工具结算约束。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  AgentTurnHistoryHelper,
  buildKernelContextEpoch,
  completeProviderTurnSnapshot,
  type InterruptedStreamPartial,
  type KernelContextEpoch,
  type KernelContextEpochClaim,
  KernelContextEpochGuard,
  KernelContextEpochStaleError,
  ProviderTurnEventReducer,
  ProviderTurnInterruptedToolError,
  QueryTurn,
  StreamConsumer,
} from '@velaros/agent-runtime'
import { AppError } from '@velaros/core/error'
import type { AgentEvent } from '@velaros/core/types'

import { ExecutionEventBus } from '../../../main/execution/Events'

const passthroughSchema = {
  safeParse: (args: Record<string, unknown>) => ({
    success: true,
    data: args,
  }),
}

test('ProviderTurnEventReducer refuses to complete while tool calls are unsettled', () => {
  const reducer = new ProviderTurnEventReducer({ turnId: 'turn-1' })

  reducer.apply({ type: 'turn-started' })
  reducer.apply({ type: 'assistant-text-delta', text: 'reading' })
  reducer.apply({ type: 'tool-started', toolCallId: 'tool-1', toolName: 'read_file' })

  assert.throws(() => reducer.complete(), /unsettled tool call/)
})

test('ProviderTurnEventReducer completes interrupted pending tools as failed snapshots', () => {
  const reducer = new ProviderTurnEventReducer({ turnId: 'turn-1' })

  reducer.apply({ type: 'turn-started' })
  reducer.apply({ type: 'assistant-text-delta', text: 'started' })
  reducer.apply({ type: 'tool-started', toolCallId: 'tool-pending', toolName: 'read_file' })
  reducer.apply({ type: 'tool-started', toolCallId: 'tool-done', toolName: 'list_dir' })
  reducer.apply({
    type: 'tool-succeeded',
    toolCallId: 'tool-done',
    output: { entries: ['src'] },
  })

  const completion = completeProviderTurnSnapshot(reducer, { interruptPendingTools: true })

  assert.deepEqual(completion.interruptedToolCallIds, ['tool-pending'])
  assert.equal(completion.snapshot.status, 'completed')
  assert.deepEqual(completion.snapshot.tools, [
    {
      toolCallId: 'tool-pending',
      toolName: 'read_file',
      status: 'failed',
      error: ProviderTurnInterruptedToolError,
    },
    {
      toolCallId: 'tool-done',
      toolName: 'list_dir',
      status: 'succeeded',
      output: { entries: ['src'] },
    },
  ])
  assert.deepEqual(completion.snapshot.diagnostics.at(-1), {
    code: 'provider-turn-tools-interrupted',
    message: 'Interrupted 1 pending provider tool call.',
    details: { toolCallIds: ['tool-pending'] },
  })
})

test('ProviderTurnEventReducer records settled tools, usage, and assistant output', () => {
  const reducer = new ProviderTurnEventReducer({ turnId: 'turn-1' })

  reducer.apply({ type: 'turn-started' })
  reducer.apply({ type: 'assistant-text-delta', text: 'done' })
  reducer.apply({ type: 'assistant-reasoning-delta', text: 'because' })
  reducer.apply({ type: 'tool-started', toolCallId: 'tool-1', toolName: 'read_file' })
  reducer.apply({
    type: 'tool-succeeded',
    toolCallId: 'tool-1',
    output: { ok: true },
  })
  reducer.apply({ type: 'usage', inputTokens: 10, outputTokens: 5 })

  const snapshot = reducer.complete()

  assert.equal(snapshot.status, 'completed')
  assert.equal(snapshot.assistantText, 'done')
  assert.equal(snapshot.reasoningText, 'because')
  assert.equal(snapshot.tools[0]?.status, 'succeeded')
  assert.deepEqual(snapshot.usage, { inputTokens: 10, outputTokens: 5 })
})

test('ProviderTurnEventReducer preserves request tool schema diagnostics', () => {
  const reducer = new ProviderTurnEventReducer({ turnId: 'turn-request-schema' })

  reducer.apply({ type: 'turn-started' })
  reducer.apply({
    type: 'request',
    availableToolNames: ['ws_read', 'recall_context'],
    toolChoiceName: 'ws_read',
    requestFingerprint: {
      id: 'fingerprint-tools',
      toolSurfaceHash: 'tool-surface-hash',
    },
    toolSchemaChars: {
      ws_read: 100,
      recall_context: 200,
    },
    toolSchemaHashes: {
      ws_read: 'hash-read',
      recall_context: 'hash-recall',
    },
  })

  const snapshot = reducer.snapshot()

  assert.deepEqual(snapshot.request?.availableToolNames, ['ws_read', 'recall_context'])
  assert.equal(snapshot.request?.toolChoiceName, 'ws_read')
  assert.deepEqual(snapshot.request?.toolSchemaChars, {
    ws_read: 100,
    recall_context: 200,
  })
  assert.deepEqual(snapshot.request?.toolSchemaHashes, {
    ws_read: 'hash-read',
    recall_context: 'hash-recall',
  })
})

test('StreamConsumer mirrors provider stream chunks into ProviderTurnEventReducer', async () => {
  async function* fullStream() {
    yield { type: 'text-delta', text: 'hello ' } as any
    yield { type: 'reasoning-delta', id: 'reason-1', text: 'because ' } as any
    yield {
      type: 'tool-call',
      toolCallId: 'tool-1',
      toolName: 'read_file',
      input: { path: 'README.md' },
    } as any
    yield {
      type: 'finish',
      finishReason: 'tool-calls',
      totalUsage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 },
    } as any
  }

  const reducer = new ProviderTurnEventReducer({ turnId: 'turn-1' })
  const consumer = new StreamConsumer({
    get: () => undefined,
    getDescriptor: () => null,
    listAvailable: () => [],
  } as any)
  const text: string[] = []
  const reasoning: string[] = []
  const toolStarts: string[] = []

  await consumer.consumeAssistantStream(
    fullStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      executor: {
        enqueue: () => undefined,
      },
      events: {
        emitTextDelta: (delta: string) => text.push(delta),
        emitReasoningDelta: (payload: { text: string }) => reasoning.push(payload.text),
        emitToolStart: (payload: { toolCallId: string }) => toolStarts.push(payload.toolCallId),
      },
      model: 'test-model',
      providerTurnReducer: reducer,
    } as any
  )

  const snapshot = reducer.snapshot()

  assert.deepEqual(text, ['hello '])
  assert.deepEqual(reasoning, ['because '])
  assert.deepEqual(toolStarts, ['tool-1'])
  assert.equal(snapshot.assistantText, 'hello ')
  assert.equal(snapshot.reasoningText, 'because ')
  assert.equal(snapshot.tools[0]?.toolCallId, 'tool-1')
  assert.equal(snapshot.tools[0]?.status, 'pending')
  assert.deepEqual(snapshot.usage, { inputTokens: 3, outputTokens: 4, totalTokens: 7 })
})

test('StreamConsumer keeps ExecutionEventBus runtime emitter bound after idle reconnect', async () => {
  async function* fullStream() {
    await new Promise((resolve) => setTimeout(resolve, 25))
    yield { type: 'text-delta', text: 'resumed' } as any
    yield { type: 'finish', finishReason: 'stop' } as any
  }

  const agentEvents: AgentEvent[] = []
  const events = new ExecutionEventBus({
    agent: (event) => agentEvents.push(event),
  })
  const consumer = new StreamConsumer({
    get: () => undefined,
    getDescriptor: () => null,
    listAvailable: () => [],
  } as any)

  const content = await consumer.consumeAssistantStream(
    fullStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      executor: {
        enqueue: () => undefined,
      },
      events,
      idleReconnectDelayMs: 5,
      model: 'test-model',
    } as any
  )

  const runtimeEvents = agentEvents.filter((event) => event.type === 'runtime')
  assert.ok(runtimeEvents.some((event) => event.payload.kind === 'reconnecting'))
  assert.ok(
    runtimeEvents.some(
      (event) => event.payload.kind === 'phase' && event.payload.teamPhase === 'executing'
    )
  )
  assert.deepEqual(content, [{ type: 'text', text: 'resumed' }])
})

test('StreamConsumer records abnormal provider finish reasons on visible output', async () => {
  async function* fullStream() {
    yield { type: 'text-delta', text: 'partial answer' } as any
    yield {
      type: 'finish',
      finishReason: 'length',
      rawFinishReason: 'length',
      totalUsage: { inputTokens: 12, outputTokens: 40, totalTokens: 52 },
    } as any
  }

  const reducer = new ProviderTurnEventReducer({ turnId: 'turn-abnormal-finish' })
  const consumer = new StreamConsumer({
    get: () => undefined,
    getDescriptor: () => null,
    listAvailable: () => [],
  } as any)

  await consumer.consumeAssistantStream(
    fullStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      executor: {
        enqueue: () => undefined,
      },
      events: {
        emitTextDelta: () => undefined,
        emitReasoningDelta: () => undefined,
        emitToolStart: () => undefined,
      },
      model: 'test-model',
      providerTurnReducer: reducer,
    } as any
  )

  const diagnostic = reducer
    .snapshot()
    .diagnostics.find((entry) => entry.code === 'provider-finish-reason')

  assert.equal(diagnostic?.details?.finishReason, 'length')
  assert.match(diagnostic?.message ?? '', /truncated|max output/i)
})

test('StreamConsumer returns provider iterator when aborted after a streamed chunk', async () => {
  let returned = false
  async function* fullStream() {
    try {
      yield { type: 'text-delta', text: 'partial' } as any
      await new Promise(() => undefined)
    } finally {
      returned = true
    }
  }

  const abortController = new AbortController()
  const consumer = new StreamConsumer({
    get: () => undefined,
    getDescriptor: () => null,
    listAvailable: () => [],
  } as any)

  const content = await consumer.consumeAssistantStream(
    fullStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: abortController.signal,
      executor: {
        enqueue: () => undefined,
      },
      events: {
        emitReasoningDelta: () => undefined,
        emitTextDelta: () => abortController.abort(),
        emitToolStart: () => undefined,
      },
      model: 'test-model',
    }
  )

  assert.deepEqual(content, [{ type: 'text', text: 'partial' }])
  assert.equal(returned, true)
})

test('StreamConsumer canonicalizes provider tool-name casing before recording tool calls', async () => {
  async function* fullStream() {
    yield {
      type: 'tool-call',
      toolCallId: 'tool-case',
      toolName: 'Sample_Tool',
      input: { command: 'pwd' },
    } as any
  }

  const reducer = new ProviderTurnEventReducer({ turnId: 'turn-tool-case' })
  const consumer = new StreamConsumer({
    get: (name: string) => (name === 'sample_tool' ? { isConcurrencySafe: () => true } : undefined),
    getDescriptor: (name: string) =>
      name === 'sample_tool' ? { categoryId: 'general' } : null,
    listAvailable: () => [],
  } as any)
  const toolStarts: Array<{
    toolCallId: string
    toolName: string
    args: Record<string, unknown>
    categoryId?: string
  }> = []
  const enqueued: Array<{ toolCallId: string; toolName: string; isConcurrencySafe: boolean }> = []

  const assistantContent = await consumer.consumeAssistantStream(
    fullStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      executor: {
        enqueue: (toolCallId: string, toolName: string, _input: unknown, isConcurrencySafe: boolean) => {
          enqueued.push({ toolCallId, toolName, isConcurrencySafe })
        },
      },
      events: {
        emitTextDelta: () => undefined,
        emitReasoningDelta: () => undefined,
        emitToolStart: (payload: {
          toolCallId: string
          toolName: string
          args: Record<string, unknown>
          categoryId?: string
        }) =>
          toolStarts.push(payload),
      },
      model: 'test-model',
      providerTurnReducer: reducer,
    } as any
  )

  assert.deepEqual(assistantContent, [
    {
      type: 'tool-call',
      toolCallId: 'tool-case',
      toolName: 'sample_tool',
      input: { command: 'pwd' },
    },
  ])
  assert.deepEqual(toolStarts, [
    {
      toolCallId: 'tool-case',
      toolName: 'sample_tool',
      args: { command: 'pwd' },
      categoryId: 'general',
    },
  ])
  assert.deepEqual(enqueued, [
    {
      toolCallId: 'tool-case',
      toolName: 'sample_tool',
      isConcurrencySafe: true,
    },
  ])
  assert.equal(reducer.snapshot().tools[0]?.toolName, 'sample_tool')
})

test('StreamConsumer synthesizes distinct ids for provider tool calls with empty ids', async () => {
  async function* fullStream() {
    yield {
      type: 'tool-call',
      toolCallId: '',
      toolName: 'read_file',
      input: { path: 'README.md' },
    } as any
    yield {
      type: 'tool-call',
      toolCallId: '',
      toolName: 'list_dir',
      input: { path: 'src' },
    } as any
  }

  const reducer = new ProviderTurnEventReducer({ turnId: 'turn-empty-tool-ids' })
  const consumer = new StreamConsumer({
    get: () => undefined,
    getDescriptor: () => null,
    listAvailable: () => [],
  } as any)
  const toolStarts: string[] = []
  const enqueued: string[] = []

  const assistantContent = await consumer.consumeAssistantStream(
    fullStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      executor: {
        enqueue: (toolCallId: string) => enqueued.push(toolCallId),
      },
      events: {
        emitTextDelta: () => undefined,
        emitReasoningDelta: () => undefined,
        emitToolStart: (payload: { toolCallId: string }) => toolStarts.push(payload.toolCallId),
      },
      model: 'test-model',
      providerTurnReducer: reducer,
    } as any
  )

  const toolIds = assistantContent
    .filter((part) => part.type === 'tool-call')
    .map((part) => part.toolCallId)

  assert.deepEqual(toolIds, ['tool-call-0', 'tool-call-1'])
  assert.deepEqual(toolStarts, toolIds)
  assert.deepEqual(enqueued, toolIds)
  assert.deepEqual(
    reducer.snapshot().tools.map((tool) => tool.toolCallId),
    toolIds
  )
})

test('StreamConsumer synthesizes distinct ids for duplicate provider tool call ids', async () => {
  async function* fullStream() {
    yield {
      type: 'tool-call',
      toolCallId: 'provider-duplicate',
      toolName: 'read_file',
      input: { path: 'README.md' },
    } as any
    yield {
      type: 'tool-call',
      toolCallId: 'provider-duplicate',
      toolName: 'list_dir',
      input: { path: 'src' },
    } as any
  }

  const reducer = new ProviderTurnEventReducer({ turnId: 'turn-duplicate-tool-ids' })
  const consumer = new StreamConsumer({
    get: () => undefined,
    getDescriptor: () => null,
    listAvailable: () => [],
  } as any)

  const assistantContent = await consumer.consumeAssistantStream(
    fullStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      executor: {
        enqueue: () => undefined,
      },
      events: {
        emitTextDelta: () => undefined,
        emitReasoningDelta: () => undefined,
        emitToolStart: () => undefined,
      },
      model: 'test-model',
      providerTurnReducer: reducer,
    } as any
  )

  const toolIds = assistantContent
    .filter((part) => part.type === 'tool-call')
    .map((part) => part.toolCallId)

  assert.deepEqual(toolIds, ['provider-duplicate', 'tool-call-0'])
  assert.deepEqual(
    reducer.snapshot().tools.map((tool) => tool.toolCallId),
    toolIds
  )
})

test('StreamConsumer treats interrupted streamed tool input as a pending tool call', async () => {
  async function* fullStream() {
    yield {
      type: 'tool-input-start',
      id: 'streaming-tool-1',
      toolName: 'write_file',
    } as any
    yield {
      type: 'tool-input-delta',
      id: 'streaming-tool-1',
      delta: '{"path":"a.ts","content":"partial',
    } as any
    yield {
      type: 'error',
      error: Object.assign(new Error('stream closed'), {
        code: 'UND_ERR_SOCKET',
      }),
    } as any
  }

  const consumer = new StreamConsumer({
    get: () => undefined,
    getDescriptor: () => null,
    listAvailable: () => [],
  } as any)
  const turnState = {
    turn: 1,
    hasToolUse: false,
    accumulatedText: '',
    hasVisibleOutput: false,
  }
  let interruptedPartial: InterruptedStreamPartial | null = null

  await assert.rejects(() =>
    consumer.consumeAssistantStream(
      fullStream(),
      turnState,
      {
        abortSignal: new AbortController().signal,
        executor: {
          enqueue: () => undefined,
        },
        events: {
          emitTextDelta: () => undefined,
          emitReasoningDelta: () => undefined,
          emitToolStart: () => undefined,
        },
        model: 'test-model',
        onInterruptedPartial: (partial: InterruptedStreamPartial) => {
          interruptedPartial = partial
        },
      } as any
    )
  )

  assert.equal(turnState.hasVisibleOutput, true)
  const partial = interruptedPartial as InterruptedStreamPartial | null
  assert.deepEqual(partial?.assistantContent, [])
  assert.equal(partial?.hasPendingToolCalls, true)
})

test('StreamConsumer recovers ended streamed tool input when final tool call is missing', async () => {
  async function* fullStream() {
    yield {
      type: 'tool-input-start',
      id: 'streaming-tool-1',
      toolName: 'read_file',
    } as any
    yield {
      type: 'tool-input-delta',
      id: 'streaming-tool-1',
      delta: '{"path":"README.md"}',
    } as any
    yield {
      type: 'tool-input-end',
      id: 'streaming-tool-1',
    } as any
    yield {
      type: 'finish',
      finishReason: 'tool-calls',
      totalUsage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 },
    } as any
  }

  const consumer = new StreamConsumer({
    get: () => undefined,
    getDescriptor: () => null,
    listAvailable: () => [],
  } as any)
  const enqueued: Array<{ toolCallId: string; toolName: string; input: Record<string, unknown> }> = []

  const assistantContent = await consumer.consumeAssistantStream(
    fullStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      executor: {
        enqueue: (
          toolCallId: string,
          toolName: string,
          input: Record<string, unknown>
        ) => enqueued.push({ toolCallId, toolName, input }),
      },
      events: {
        emitTextDelta: () => undefined,
        emitReasoningDelta: () => undefined,
        emitToolStart: () => undefined,
        emitToolMetadata: () => undefined,
      },
      model: 'test-model',
    } as any
  )

  assert.deepEqual(assistantContent, [
    {
      type: 'tool-call',
      toolCallId: 'streaming-tool-1',
      toolName: 'read_file',
      input: { path: 'README.md' },
    },
  ])
  assert.deepEqual(enqueued, [
    {
      toolCallId: 'streaming-tool-1',
      toolName: 'read_file',
      input: { path: 'README.md' },
    },
  ])
})

test('StreamConsumer recovers parseable streamed tool input without an explicit input end', async () => {
  async function* fullStream() {
    yield {
      type: 'tool-input-start',
      id: 'streaming-tool-no-end',
      toolName: 'read_file',
    } as any
    yield {
      type: 'tool-input-delta',
      id: 'streaming-tool-no-end',
      delta: '{"path":"README.md"}',
    } as any
    yield {
      type: 'finish',
      finishReason: 'tool-calls',
      totalUsage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 },
    } as any
  }

  const consumer = new StreamConsumer({
    get: () => undefined,
    getDescriptor: () => null,
    listAvailable: () => [],
  } as any)
  const enqueued: Array<{ toolCallId: string; toolName: string; input: Record<string, unknown> }> = []

  const assistantContent = await consumer.consumeAssistantStream(
    fullStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      executor: {
        enqueue: (
          toolCallId: string,
          toolName: string,
          input: Record<string, unknown>
        ) => enqueued.push({ toolCallId, toolName, input }),
      },
      events: {
        emitTextDelta: () => undefined,
        emitReasoningDelta: () => undefined,
        emitToolStart: () => undefined,
        emitToolMetadata: () => undefined,
      },
      model: 'test-model',
    } as any
  )

  assert.deepEqual(assistantContent, [
    {
      type: 'tool-call',
      toolCallId: 'streaming-tool-no-end',
      toolName: 'read_file',
      input: { path: 'README.md' },
    },
  ])
  assert.deepEqual(enqueued, [
    {
      toolCallId: 'streaming-tool-no-end',
      toolName: 'read_file',
      input: { path: 'README.md' },
    },
  ])
})

test('StreamConsumer emits tool input metadata after streamed arguments become executable', async () => {
  async function* fullStream() {
    yield {
      type: 'tool-input-start',
      id: 'streaming-tool-1',
      toolName: 'write_file',
    } as any
    yield {
      type: 'tool-input-delta',
      id: 'streaming-tool-1',
      delta: '{"path":"a.ts",',
    } as any
    yield {
      type: 'tool-input-delta',
      id: 'streaming-tool-1',
      delta: '"content":"ok"}',
    } as any
    yield {
      type: 'tool-input-end',
      id: 'streaming-tool-1',
    } as any
    yield {
      type: 'tool-call',
      toolCallId: 'streaming-tool-1',
      toolName: 'write_file',
      input: { path: 'a.ts', content: 'ok' },
    } as any
  }

  const consumer = new StreamConsumer({
    get: () => undefined,
    getDescriptor: () => null,
    listAvailable: () => [],
  } as any)
  const events: Array<{ type: string; toolCallId: string; metadata?: Record<string, unknown> }> = []
  const enqueued: string[] = []

  await consumer.consumeAssistantStream(
    fullStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      executor: {
        enqueue: (toolCallId: string) => enqueued.push(toolCallId),
      },
      events: {
        emitTextDelta: () => undefined,
        emitReasoningDelta: () => undefined,
        emitToolStart: (payload: { toolCallId: string }) =>
          events.push({ type: 'start', toolCallId: payload.toolCallId }),
        emitToolMetadata: (payload: { toolCallId: string; metadata?: Record<string, unknown> }) =>
          events.push({
            type: 'metadata',
            toolCallId: payload.toolCallId,
            metadata: payload.metadata,
          }),
      },
      model: 'test-model',
    } as any
  )

  assert.deepEqual(
    events.map((event) => event.type),
    ['start', 'metadata']
  )
  assert.deepEqual(enqueued, ['streaming-tool-1'])
  assert.deepEqual(events[1]?.metadata, {
    phase: 'tool-input-ready',
    inputChars: 30,
    streamedInput: true,
  })
})

test('StreamConsumer rejects streamed tool input when the final tool name changes', async () => {
  async function* fullStream() {
    yield {
      type: 'tool-input-start',
      id: 'streaming-tool-1',
      toolName: 'write_file',
    } as any
    yield {
      type: 'tool-input-delta',
      id: 'streaming-tool-1',
      delta: '{"path":"a.ts"}',
    } as any
    yield {
      type: 'tool-input-end',
      id: 'streaming-tool-1',
    } as any
    yield {
      type: 'tool-call',
      toolCallId: 'streaming-tool-1',
      toolName: 'read_file',
      input: { path: 'a.ts' },
    } as any
  }

  const consumer = new StreamConsumer({
    get: () => undefined,
    getDescriptor: () => null,
    listAvailable: () => [],
  } as any)

  const result = await consumer.consumeAssistantStream(
    fullStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      executor: {
        enqueue: () => undefined,
      },
      events: {
        emitTextDelta: () => undefined,
        emitReasoningDelta: () => undefined,
        emitToolStart: () => undefined,
      },
      model: 'test-model',
    } as any
  ).then(
    () => null,
    (error) => error
  )

  assert.ok(result instanceof AppError)
  assert.equal(result.code, 'MODEL_STREAM_INTERRUPTED')
  assert.equal(result.context?.source, 'stream-tool-input')
  assert.equal(result.context?.reason, 'tool_input_name_mismatch')
  assert.equal(result.context?.toolName, 'write_file')
  assert.equal(result.context?.finalToolName, 'read_file')
})

test('StreamConsumer rejects malformed streamed tool input fragments', async () => {
  const cases: Array<{
    name: string
    reason: string
    parts: Array<Record<string, unknown>>
  }> = [
    {
      name: 'delta before start',
      reason: 'tool_input_delta_before_start',
      parts: [
        {
          type: 'tool-input-delta',
          id: 'tool-1',
          delta: '{"path"',
        },
      ],
    },
    {
      name: 'end before start',
      reason: 'tool_input_end_before_start',
      parts: [
        {
          type: 'tool-input-end',
          id: 'tool-1',
        },
      ],
    },
    {
      name: 'duplicate start',
      reason: 'duplicate_tool_input_start',
      parts: [
        {
          type: 'tool-input-start',
          id: 'tool-1',
          toolName: 'write_file',
        },
        {
          type: 'tool-input-start',
          id: 'tool-1',
          toolName: 'write_file',
        },
      ],
    },
    {
      name: 'delta after end',
      reason: 'tool_input_delta_after_end',
      parts: [
        {
          type: 'tool-input-start',
          id: 'tool-1',
          toolName: 'write_file',
        },
        {
          type: 'tool-input-end',
          id: 'tool-1',
        },
        {
          type: 'tool-input-delta',
          id: 'tool-1',
          delta: '{"path"',
        },
      ],
    },
  ]

  for (const item of cases) {
    async function* fullStream() {
      for (const part of item.parts) {
        yield part as any
      }
    }

    const consumer = new StreamConsumer({
      get: () => undefined,
      getDescriptor: () => null,
      listAvailable: () => [],
    } as any)

    const result = await consumer.consumeAssistantStream(
      fullStream(),
      {
        turn: 1,
        hasToolUse: false,
        accumulatedText: '',
        hasVisibleOutput: false,
      },
      {
        abortSignal: new AbortController().signal,
        executor: {
          enqueue: () => undefined,
        },
        events: {
          emitTextDelta: () => undefined,
          emitReasoningDelta: () => undefined,
          emitToolStart: () => undefined,
        },
        model: 'test-model',
      } as any
    ).then(
      () => null,
      (error) => error
    )

    assert.ok(result instanceof AppError, item.name)
    assert.equal(result.code, 'MODEL_STREAM_INTERRUPTED', item.name)
    assert.equal(result.context?.source, 'stream-tool-input', item.name)
    assert.equal(result.context?.reason, item.reason, item.name)
  }
})

test('QueryTurn recovers ended streamed tool input when final tool call is missing', async () => {
  async function* fullStream() {
    yield {
      type: 'tool-input-start',
      id: 'query-streaming-tool-1',
      toolName: 'read_file',
    } as any
    yield {
      type: 'tool-input-delta',
      id: 'query-streaming-tool-1',
      delta: '{"path":"README.md"}',
    } as any
    yield {
      type: 'tool-input-end',
      id: 'query-streaming-tool-1',
    } as any
    yield {
      type: 'finish',
      finishReason: 'tool-calls',
      totalUsage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 },
    } as any
  }

  const history: any[] = [{ role: 'user', content: 'inspect files' }]
  const modelRequestService = {
    openAgentQueryTurn: () => ({ fullStream: fullStream() }),
  }
  const toolRegistry = {
    get: (toolName: string) => ({
      schema: passthroughSchema,
      execute: async (input: Record<string, unknown>) => ({ toolName, input }),
    }),
    getDescriptor: () => null,
    listAvailable: (_ctx: unknown, allowList: string[] = []) =>
      allowList.map((name) => ({ name })),
    toAiTools: (_ctx: unknown, allowList: string[] = []) =>
      Object.fromEntries(allowList.map((name) => [name, { description: name }])),
  }
  const queryTurn = new QueryTurn(
    toolRegistry as any,
    new AgentTurnHistoryHelper(),
    modelRequestService as any
  )
  const toolStarts: string[] = []

  const result = await queryTurn.executeQueryTurn({
    provider: () => ({}) as any,
    model: 'test-model',
    systemPrompt: 'You are testing.',
    history,
    toolSchemaChars: { read_file: 0 },
    toolContext: createQueryTurnToolContext() as any,
    allowedTools: ['read_file'],
    events: {
      emitRuntime: () => undefined,
      emitToolStart: (payload: { toolCallId: string }) => toolStarts.push(payload.toolCallId),
    } as any,
  })

  const assistant = history.find((message) => message.role === 'assistant')
  const tool = history.find((message) => message.role === 'tool')
  const assistantToolCall = assistant.content.find(
    (part: { type: string }) => part.type === 'tool-call'
  )

  assert.equal(result.hasToolUse, true)
  assert.deepEqual(toolStarts, ['query-streaming-tool-1'])
  assert.deepEqual(assistantToolCall, {
    type: 'tool-call',
    toolCallId: 'query-streaming-tool-1',
    toolName: 'read_file',
    input: { path: 'README.md' },
  })
  assert.equal(tool.content[0]?.toolCallId, 'query-streaming-tool-1')
})

test('QueryTurn recovers parseable streamed tool input without an explicit input end', async () => {
  async function* fullStream() {
    yield {
      type: 'tool-input-start',
      id: 'query-streaming-tool-no-end',
      toolName: 'read_file',
    } as any
    yield {
      type: 'tool-input-delta',
      id: 'query-streaming-tool-no-end',
      delta: '{"path":"README.md"}',
    } as any
    yield {
      type: 'finish',
      finishReason: 'tool-calls',
      totalUsage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 },
    } as any
  }

  const history: any[] = [{ role: 'user', content: 'inspect files' }]
  const modelRequestService = {
    openAgentQueryTurn: () => ({ fullStream: fullStream() }),
  }
  const toolRegistry = {
    get: (toolName: string) => ({
      schema: passthroughSchema,
      execute: async (input: Record<string, unknown>) => ({ toolName, input }),
    }),
    getDescriptor: () => null,
    listAvailable: (_ctx: unknown, allowList: string[] = []) =>
      allowList.map((name) => ({ name })),
    toAiTools: (_ctx: unknown, allowList: string[] = []) =>
      Object.fromEntries(allowList.map((name) => [name, { description: name }])),
  }
  const queryTurn = new QueryTurn(
    toolRegistry as any,
    new AgentTurnHistoryHelper(),
    modelRequestService as any
  )
  const toolStarts: string[] = []

  const result = await queryTurn.executeQueryTurn({
    provider: () => ({}) as any,
    model: 'test-model',
    systemPrompt: 'You are testing.',
    history,
    toolSchemaChars: { read_file: 0 },
    toolContext: createQueryTurnToolContext() as any,
    allowedTools: ['read_file'],
    events: {
      emitRuntime: () => undefined,
      emitToolStart: (payload: { toolCallId: string }) => toolStarts.push(payload.toolCallId),
    } as any,
  })

  const assistant = history.find((message) => message.role === 'assistant')
  const tool = history.find((message) => message.role === 'tool')
  const assistantToolCall = assistant.content.find(
    (part: { type: string }) => part.type === 'tool-call'
  )

  assert.equal(result.hasToolUse, true)
  assert.deepEqual(toolStarts, ['query-streaming-tool-no-end'])
  assert.deepEqual(assistantToolCall, {
    type: 'tool-call',
    toolCallId: 'query-streaming-tool-no-end',
    toolName: 'read_file',
    input: { path: 'README.md' },
  })
  assert.equal(tool.content[0]?.toolCallId, 'query-streaming-tool-no-end')
})

test('QueryTurn synthesizes distinct ids for provider tool calls with empty ids', async () => {
  async function* fullStream() {
    yield {
      type: 'tool-call',
      toolCallId: '',
      toolName: 'read_file',
      input: { path: 'README.md' },
    } as any
    yield {
      type: 'tool-call',
      toolCallId: '',
      toolName: 'list_dir',
      input: { path: 'src' },
    } as any
  }

  const history: any[] = [{ role: 'user', content: 'inspect files' }]
  let capturedRequest: any
  const modelRequestService = {
    openAgentQueryTurn: (input: any) => {
      capturedRequest = input
      return { fullStream: fullStream() }
    },
  }
  const toolRegistry = {
    get: (toolName: string) => ({
      schema: passthroughSchema,
      execute: async (input: Record<string, unknown>) => ({ toolName, input }),
    }),
    getDescriptor: () => null,
    listAvailable: (_ctx: unknown, allowList: string[] = []) =>
      allowList.map((name) => ({ name })),
    toAiTools: (_ctx: unknown, allowList: string[] = []) =>
      Object.fromEntries(allowList.map((name) => [name, { description: name }])),
  }
  const queryTurn = new QueryTurn(
    toolRegistry as any,
    new AgentTurnHistoryHelper(),
    modelRequestService as any
  )
  const toolStarts: string[] = []

  await queryTurn.executeQueryTurn({
    provider: () => ({}) as any,
    model: 'test-model',
    modelRequestOptions: {
      providerOptions: {
        openai: { reasoningEffort: 'medium' },
      },
    },
    systemPrompt: 'You are testing.',
    history,
    toolSchemaChars: { list_dir: 0, read_file: 0 },
    toolContext: createQueryTurnToolContext() as any,
    allowedTools: ['read_file', 'list_dir'],
    events: {
      emitToolStart: (payload: { toolCallId: string }) => toolStarts.push(payload.toolCallId),
    } as any,
  })

  const assistant = history.find((message) => message.role === 'assistant')
  const tool = history.find((message) => message.role === 'tool')
  const assistantToolIds = assistant.content
    .filter((part: { type: string }) => part.type === 'tool-call')
    .map((part: { toolCallId: string }) => part.toolCallId)
  const resultToolIds = tool.content.map((part: { toolCallId: string }) => part.toolCallId)

  assert.deepEqual(assistantToolIds, ['tool-call-0', 'tool-call-1'])
  assert.deepEqual(toolStarts, assistantToolIds)
  assert.deepEqual(resultToolIds, assistantToolIds)
  assert.equal(capturedRequest.providerOptions.openai.reasoningEffort, 'medium')
  assert.match(
    capturedRequest.providerOptions.velaros.promptCacheKey,
    /^session-query-cache-key-[a-f0-9]{8}$/
  )
})

test('QueryTurn canonicalizes provider tool-name casing before writing history', async () => {
  async function* fullStream() {
    yield {
      type: 'tool-call',
      toolCallId: 'query-tool-case',
      toolName: 'Sample_Tool',
      input: { command: 'pwd' },
    } as any
  }

  const history: any[] = [{ role: 'user', content: 'run sample tool' }]
  const modelRequestService = {
    openAgentQueryTurn: () => ({ fullStream: fullStream() }),
  }
  const toolRegistry = {
    get: (toolName: string) =>
      toolName === 'sample_tool'
        ? {
            schema: passthroughSchema,
            execute: async (input: Record<string, unknown>) => ({ toolName, input }),
            isConcurrencySafe: () => true,
          }
        : undefined,
    getDescriptor: () => ({ categoryId: 'general' }),
    listAvailable: (_ctx: unknown, allowList: string[] = []) =>
      allowList.map((name) => ({ name })),
    toAiTools: (_ctx: unknown, allowList: string[] = []) =>
      Object.fromEntries(allowList.map((name) => [name, { description: name }])),
  }
  const queryTurn = new QueryTurn(
    toolRegistry as any,
    new AgentTurnHistoryHelper(),
    modelRequestService as any
  )
  const toolStarts: string[] = []

  await queryTurn.executeQueryTurn({
    provider: () => ({}) as any,
    model: 'test-model',
    systemPrompt: 'You are testing.',
    history,
    toolSchemaChars: { sample_tool: 0 },
    toolContext: createQueryTurnToolContext() as any,
    allowedTools: ['sample_tool'],
    events: {
      emitToolStart: (payload: { toolName: string }) => toolStarts.push(payload.toolName),
    } as any,
  })

  const assistant = history.find((message) => message.role === 'assistant')
  const tool = history.find((message) => message.role === 'tool')
  const assistantTool = assistant.content.find(
    (part: { type: string }) => part.type === 'tool-call'
  )
  const toolResult = tool.content[0]

  assert.equal(assistantTool.toolName, 'sample_tool')
  assert.equal(toolResult.toolName, 'sample_tool')
  assert.deepEqual(toolStarts, ['sample_tool'])
})

test('QueryTurn emits tool input metadata for streamed provider arguments', async () => {
  async function* fullStream() {
    yield {
      type: 'tool-input-start',
      id: 'query-streaming-tool',
      toolName: 'write_file',
    } as any
    yield {
      type: 'tool-input-delta',
      id: 'query-streaming-tool',
      delta: '{"path":"a.ts",',
    } as any
    yield {
      type: 'tool-input-delta',
      id: 'query-streaming-tool',
      delta: '"content":"ok"}',
    } as any
    yield {
      type: 'tool-input-end',
      id: 'query-streaming-tool',
    } as any
    yield {
      type: 'tool-call',
      toolCallId: 'query-streaming-tool',
      toolName: 'write_file',
      input: { path: 'a.ts', content: 'ok' },
    } as any
  }

  const history: any[] = [{ role: 'user', content: 'write a file' }]
  const modelRequestService = {
    openAgentQueryTurn: () => ({ fullStream: fullStream() }),
  }
  const toolRegistry = {
    get: (toolName: string) => ({
      schema: passthroughSchema,
      execute: async (input: Record<string, unknown>) => ({ toolName, input }),
    }),
    getDescriptor: () => null,
    listAvailable: (_ctx: unknown, allowList: string[] = []) =>
      allowList.map((name) => ({ name })),
    toAiTools: (_ctx: unknown, allowList: string[] = []) =>
      Object.fromEntries(allowList.map((name) => [name, { description: name }])),
  }
  const queryTurn = new QueryTurn(
    toolRegistry as any,
    new AgentTurnHistoryHelper(),
    modelRequestService as any
  )
  const events: Array<{ type: string; toolCallId: string; metadata?: Record<string, unknown> }> = []

  await queryTurn.executeQueryTurn({
    provider: () => ({}) as any,
    model: 'test-model',
    systemPrompt: 'You are testing.',
    history,
    toolSchemaChars: { write_file: 0 },
    toolContext: createQueryTurnToolContext() as any,
    allowedTools: ['write_file'],
    events: {
      emitToolStart: (payload: { toolCallId: string }) =>
        events.push({ type: 'start', toolCallId: payload.toolCallId }),
      emitToolMetadata: (payload: { toolCallId: string; metadata?: Record<string, unknown> }) =>
        events.push({
          type: 'metadata',
          toolCallId: payload.toolCallId,
          metadata: payload.metadata,
        }),
    } as any,
  })

  assert.deepEqual(
    events.map((event) => event.type),
    ['start', 'metadata']
  )
  assert.deepEqual(events[1]?.metadata, {
    phase: 'tool-input-ready',
    inputChars: 30,
    streamedInput: true,
  })
  const tool = history.find((message) => message.role === 'tool')
  assert.equal(tool.content[0]?.toolCallId, 'query-streaming-tool')
})

test('QueryTurn rejects streamed tool input when the final tool name changes', async () => {
  async function* fullStream() {
    yield {
      type: 'tool-input-start',
      id: 'query-streaming-tool',
      toolName: 'write_file',
    } as any
    yield {
      type: 'tool-input-delta',
      id: 'query-streaming-tool',
      delta: '{"path":"a.ts"}',
    } as any
    yield {
      type: 'tool-input-end',
      id: 'query-streaming-tool',
    } as any
    yield {
      type: 'tool-call',
      toolCallId: 'query-streaming-tool',
      toolName: 'read_file',
      input: { path: 'a.ts' },
    } as any
  }

  const history: any[] = [{ role: 'user', content: 'write a file' }]
  const modelRequestService = {
    openAgentQueryTurn: () => ({ fullStream: fullStream() }),
  }
  const toolRegistry = {
    get: (toolName: string) => ({
      schema: passthroughSchema,
      execute: async (input: Record<string, unknown>) => ({ toolName, input }),
    }),
    getDescriptor: () => null,
    listAvailable: (_ctx: unknown, allowList: string[] = []) =>
      allowList.map((name) => ({ name })),
    toAiTools: (_ctx: unknown, allowList: string[] = []) =>
      Object.fromEntries(allowList.map((name) => [name, { description: name }])),
  }
  const queryTurn = new QueryTurn(
    toolRegistry as any,
    new AgentTurnHistoryHelper(),
    modelRequestService as any
  )

  await assert.rejects(
    () =>
      queryTurn.executeQueryTurn({
        provider: () => ({}) as any,
        model: 'test-model',
        systemPrompt: 'You are testing.',
        history,
        toolSchemaChars: { read_file: 0, write_file: 0 },
        toolContext: createQueryTurnToolContext() as any,
        allowedTools: ['read_file', 'write_file'],
      }),
    (error) =>
      error instanceof AppError &&
      error.code === 'MODEL_STREAM_INTERRUPTED' &&
      error.context?.source === 'stream-tool-input' &&
      error.context?.reason === 'tool_input_name_mismatch' &&
      error.context?.toolName === 'write_file' &&
      error.context?.finalToolName === 'read_file'
  )
})

test('QueryTurn rejects reasoning-only streams as empty visible answers', async () => {
  async function* fullStream() {
    yield { type: 'reasoning-delta', id: 'query-reasoning', text: 'thinking only' } as any
  }

  const history: any[] = [{ role: 'user', content: 'answer plainly' }]
  const modelRequestService = {
    openAgentQueryTurn: () => ({ fullStream: fullStream() }),
  }
  const toolRegistry = {
    get: () => undefined,
    getDescriptor: () => null,
    listAvailable: () => [],
    toAiTools: () => ({}),
  }
  const queryTurn = new QueryTurn(
    toolRegistry as any,
    new AgentTurnHistoryHelper(),
    modelRequestService as any
  )
  const reasoning: string[] = []

  await assert.rejects(
    () =>
      queryTurn.executeQueryTurn({
        provider: () => ({}) as any,
        model: 'test-model',
        systemPrompt: 'You are testing.',
        history,
        toolSchemaChars: {},
        toolContext: createQueryTurnToolContext() as any,
        allowedTools: [],
        events: {
          emitReasoningDelta: (payload: { text: string }) => reasoning.push(payload.text),
        } as any,
      }),
    (error) =>
      error instanceof AppError &&
      error.code === 'MODEL_EMPTY_RESPONSE' &&
      error.context?.source === 'query-stream-empty-response'
  )

  assert.deepEqual(reasoning, ['thinking only'])
  assert.deepEqual(history, [{ role: 'user', content: 'answer plainly' }])
})

test('QueryTurn fails stalled provider streams instead of hanging worker turns', async () => {
  async function* fullStream() {
    await new Promise<never>(() => undefined)
    yield { type: 'text-delta', text: 'unreachable' }
  }

  const modelRequestService = {
    openAgentQueryTurn: () => ({ fullStream: fullStream() }),
  }
  const toolRegistry = {
    get: () => null,
    getDescriptor: () => null,
    listAvailable: () => [],
    toAiTools: () => ({}),
  }
  const queryTurn = new QueryTurn(
    toolRegistry as any,
    new AgentTurnHistoryHelper(),
    modelRequestService as any
  )

  const result = await Promise.race([
    queryTurn.executeQueryTurn({
      provider: () => ({}) as any,
      model: 'test-model',
      systemPrompt: 'You are testing.',
      history: [{ role: 'user', content: 'run' }] as any[],
      toolSchemaChars: {},
      toolContext: createQueryTurnToolContext() as any,
      allowedTools: [],
      idleStallTimeoutMs: 10,
    }).then(
      () => null,
      (error) => error
    ),
    new Promise<Error>((resolve) => {
      setTimeout(() => resolve(new Error('query stream stall guard did not fire')), 60)
    }),
  ])

  assert.ok(result instanceof AppError)
  assert.equal(result.code, 'MODEL_STREAM_STALLED')
  assert.equal(result.context?.source, 'query-idle-stall')
})

test('QueryTurn returns provider iterator when aborted after a streamed chunk', async () => {
  let returned = false
  async function* fullStream() {
    try {
      yield { type: 'text-delta', text: 'partial' } as any
      await new Promise(() => undefined)
    } finally {
      returned = true
    }
  }

  const modelRequestService = {
    openAgentQueryTurn: () => ({ fullStream: fullStream() }),
  }
  const toolRegistry = {
    get: () => null,
    getDescriptor: () => null,
    listAvailable: () => [],
    toAiTools: () => ({}),
  }
  const queryTurn = new QueryTurn(
    toolRegistry as any,
    new AgentTurnHistoryHelper(),
    modelRequestService as any
  )
  const abortController = new AbortController()
  const toolContext = createQueryTurnToolContext()
  toolContext.abortSignal = abortController.signal

  const result = await queryTurn.executeQueryTurn({
    provider: () => ({}) as any,
    model: 'test-model',
    systemPrompt: 'You are testing.',
    history: [{ role: 'user', content: 'run' }] as any[],
    toolSchemaChars: {},
    toolContext: toolContext as any,
    allowedTools: [],
    streamTextDeltas: true,
    events: {
      emitTextDelta: () => abortController.abort(),
    } as any,
  })

  assert.equal(result.text, '')
  assert.equal(returned, true)
})

test('QueryTurn emits split cache usage telemetry', async () => {
  async function* fullStream() {
    yield { type: 'text-delta', text: 'done' } as any
    yield {
      type: 'finish-step',
      finishReason: 'stop',
      usage: {
        inputTokens: 120,
        outputTokens: 30,
        totalTokens: 150,
        inputTokenDetails: {
          cacheReadTokens: 40,
          cacheWriteTokens: 12,
        },
      },
    } as any
  }

  const history: any[] = [{ role: 'user', content: 'run' }]
  const modelRequestService = {
    openAgentQueryTurn: () => ({ fullStream: fullStream() }),
  }
  const toolRegistry = {
    get: () => null,
    getDescriptor: () => null,
    listAvailable: () => [],
    toAiTools: () => ({}),
  }
  const queryTurn = new QueryTurn(
    toolRegistry as any,
    new AgentTurnHistoryHelper(),
    modelRequestService as any
  )
  const runtimeEvents: Array<{
    kind?: string
    cachedInputTokens?: LooseOptional<number>
    cacheReadInputTokens?: LooseOptional<number>
    cacheWriteInputTokens?: LooseOptional<number>
  }> = []

  await queryTurn.executeQueryTurn({
    provider: () => ({}) as any,
    model: 'test-model',
    systemPrompt: 'You are testing.',
    history,
    toolSchemaChars: {},
    toolContext: createQueryTurnToolContext() as any,
    allowedTools: [],
    events: {
      emitRuntime: (event: {
        kind?: string
        cachedInputTokens?: LooseOptional<number>
        cacheReadInputTokens?: LooseOptional<number>
        cacheWriteInputTokens?: LooseOptional<number>
      }) => runtimeEvents.push(event),
    } as any,
  })

  const usageTelemetry = runtimeEvents.find((event) => event.kind === 'usage-telemetry')

  assert.equal(usageTelemetry?.cachedInputTokens, 40)
  assert.equal(usageTelemetry?.cacheReadInputTokens, 40)
  assert.equal(usageTelemetry?.cacheWriteInputTokens, 12)
})

test('QueryTurn exposes clamped visible output usage telemetry', async () => {
  async function* fullStream() {
    yield { type: 'text-delta', text: 'done' } as any
    yield {
      type: 'finish',
      finishReason: 'stop',
      totalUsage: {
        inputTokens: 20,
        outputTokens: 4,
        totalTokens: 24,
        outputTokensDetails: {
          reasoningTokens: 10,
        },
      },
    } as any
  }

  const history: any[] = [{ role: 'user', content: 'run' }]
  const modelRequestService = {
    openAgentQueryTurn: () => ({ fullStream: fullStream() }),
  }
  const toolRegistry = {
    get: () => null,
    getDescriptor: () => null,
    listAvailable: () => [],
    toAiTools: () => ({}),
  }
  const queryTurn = new QueryTurn(
    toolRegistry as any,
    new AgentTurnHistoryHelper(),
    modelRequestService as any
  )
  const runtimeEvents: Array<{
    kind?: string
    outputTokens?: LooseOptional<number>
    reasoningTokens?: LooseOptional<number>
    visibleOutputTokens?: LooseOptional<number>
  }> = []

  await queryTurn.executeQueryTurn({
    provider: () => ({}) as any,
    model: 'test-model',
    systemPrompt: 'You are testing.',
    history,
    toolSchemaChars: {},
    toolContext: createQueryTurnToolContext() as any,
    allowedTools: [],
    events: {
      emitRuntime: (event: {
        kind?: string
        outputTokens?: LooseOptional<number>
        reasoningTokens?: LooseOptional<number>
        visibleOutputTokens?: LooseOptional<number>
      }) => runtimeEvents.push(event),
    } as any,
  })

  const usageTelemetry = runtimeEvents.find((event) => event.kind === 'usage-telemetry')

  assert.equal(usageTelemetry?.outputTokens, 4)
  assert.equal(usageTelemetry?.reasoningTokens, 10)
  assert.equal(usageTelemetry?.visibleOutputTokens, 0)
})

test('QueryTurn records abnormal provider finish reasons on completed snapshots', async () => {
  async function* fullStream() {
    yield { type: 'text-delta', text: 'filtered answer' } as any
    yield {
      type: 'finish',
      finishReason: 'content_filter',
      rawFinishReason: 'content_filter',
      totalUsage: { inputTokens: 20, outputTokens: 5, totalTokens: 25 },
    } as any
  }

  const snapshots: any[] = []
  const modelRequestService = {
    openAgentQueryTurn: () => ({ fullStream: fullStream() }),
  }
  const toolRegistry = {
    get: () => null,
    getDescriptor: () => null,
    listAvailable: () => [],
    toAiTools: () => ({}),
  }
  const queryTurn = new QueryTurn(
    toolRegistry as any,
    new AgentTurnHistoryHelper(),
    modelRequestService as any
  )

  await queryTurn.executeQueryTurn({
    provider: () => ({}) as any,
    model: 'test-model',
    systemPrompt: 'You are testing.',
    history: [{ role: 'user', content: 'run' }] as any[],
    toolSchemaChars: {},
    toolContext: createQueryTurnToolContext() as any,
    allowedTools: [],
    onProviderTurnSnapshot: (snapshot: unknown) => snapshots.push(snapshot),
  })

  const diagnostic = snapshots
    .at(-1)
    ?.diagnostics.find((entry: { code: string }) => entry.code === 'provider-finish-reason')

  assert.equal(diagnostic?.details?.finishReason, 'content_filter')
  assert.match(diagnostic?.message ?? '', /content filter/i)
})

test('QueryTurn snapshots context epoch when provider request fails before stream opens', async () => {
  const snapshots: any[] = []
  const modelRequestService = {
    openAgentQueryTurn: () => {
      throw new Error('query stream open failed')
    },
  }
  const toolRegistry = {
    get: () => null,
    getDescriptor: () => null,
    listAvailable: () => [],
    toAiTools: () => ({}),
  }
  const queryTurn = new QueryTurn(
    toolRegistry as any,
    new AgentTurnHistoryHelper(),
    modelRequestService as any
  )

  await assert.rejects(
    () =>
      queryTurn.executeQueryTurn({
        provider: () => ({}) as any,
        model: 'test-model',
        systemPrompt: 'You are testing.',
        history: [{ role: 'user', content: 'run' }] as any[],
        toolSchemaChars: {},
        toolContext: {
          ...createQueryTurnToolContext(),
          sessionId: 'query-open-failure-test',
        } as any,
        allowedTools: [],
        onProviderTurnSnapshot: (snapshot: unknown) => snapshots.push(snapshot),
      }),
    /query stream open failed/
  )

  const diagnostics = snapshots.at(-1)?.diagnostics ?? []
  const contextEpoch = diagnostics.find(
    (entry: { code: string }) => entry.code === 'context-epoch'
  )
  const prefixShape = diagnostics.find(
    (entry: { code: string }) => entry.code === 'cache-prefix-shape'
  )

  assert.equal(contextEpoch?.details?.sessionId, 'query-open-failure-test')
  assert.equal(contextEpoch?.details?.phase, 'query')
  assert.equal(contextEpoch?.details?.model, 'test-model')
  assert.ok(prefixShape, 'expected prefix shape diagnostic to be retained')
})

test('QueryTurn rejects stale context epochs before opening the provider request', async () => {
  let opened = false
  const claims: KernelContextEpoch[] = []
  const modelRequestService = {
    openAgentQueryTurn: () => {
      opened = true
      throw new Error('provider should not open')
    },
  }
  const toolRegistry = {
    get: () => null,
    getDescriptor: () => null,
    listAvailable: () => [],
    toAiTools: () => ({}),
  }
  const contextEpochGuard = {
    claim: (epoch: KernelContextEpoch): KernelContextEpochClaim => {
      claims.push(epoch)
      return { key: `${epoch.sessionId}:${epoch.phase}`, revision: 1, epoch }
    },
    assertCurrent: (claim: KernelContextEpochClaim): void => {
      throw new KernelContextEpochStaleError(claim, 2)
    },
  }
  const queryTurn = new QueryTurn(
    toolRegistry as any,
    new AgentTurnHistoryHelper(),
    modelRequestService as any
  )

  await assert.rejects(
    () =>
      queryTurn.executeQueryTurn({
        provider: () => ({}) as any,
        model: 'test-model',
        systemPrompt: 'You are testing.',
        history: [{ role: 'user', content: 'run' }] as any[],
        toolSchemaChars: {},
        toolContext: {
          ...createQueryTurnToolContext(),
          sessionId: 'query-stale-epoch-test',
        } as any,
        allowedTools: [],
        contextEpochGuard: contextEpochGuard as any,
      }),
    KernelContextEpochStaleError
  )

  assert.equal(opened, false)
  assert.equal(claims[0]?.sessionId, 'query-stale-epoch-test')
})

test('QueryTurn rejects active provider chunks after a newer context epoch claim', async () => {
  const guard = new KernelContextEpochGuard()
  const textDeltas: string[] = []
  async function* fullStream() {
    yield { type: 'text-delta', text: 'first' } as any
    guard.claim(buildKernelContextEpoch({
      sessionId: 'query-active-stale-epoch-test',
      phase: 'query',
      turn: null,
      model: 'test-model',
      messageCount: 2,
      availableToolNames: [],
      contextUsage: {
        estimatedTokens: 20,
        tokenPercent: 2,
        usableContextWindow: 1000,
      },
    }))
    yield { type: 'text-delta', text: 'stale second' } as any
  }
  const modelRequestService = {
    openAgentQueryTurn: () => ({ fullStream: fullStream() }),
  }
  const toolRegistry = {
    get: () => null,
    getDescriptor: () => null,
    listAvailable: () => [],
    toAiTools: () => ({}),
  }
  const queryTurn = new QueryTurn(
    toolRegistry as any,
    new AgentTurnHistoryHelper(),
    modelRequestService as any
  )

  await assert.rejects(
    () =>
      queryTurn.executeQueryTurn({
        provider: () => ({}) as any,
        model: 'test-model',
        systemPrompt: 'You are testing.',
        history: [{ role: 'user', content: 'run' }] as any[],
        toolSchemaChars: {},
        toolContext: {
          ...createQueryTurnToolContext(),
          sessionId: 'query-active-stale-epoch-test',
        } as any,
        allowedTools: [],
        contextEpochGuard: guard,
        streamTextDeltas: true,
        events: {
          emitTextDelta: (text: string) => textDeltas.push(text),
        } as any,
      }),
    KernelContextEpochStaleError
  )

  assert.deepEqual(textDeltas, ['first'])
})

test('QueryTurn compares provider prefix shape across turns in the same session', async () => {
  async function* fullStream() {
    yield { type: 'text-delta', text: 'done' } as any
    yield {
      type: 'finish',
      finishReason: 'stop',
      totalUsage: { inputTokens: 20, outputTokens: 2, totalTokens: 22 },
    } as any
  }

  const modelRequestService = {
    openAgentQueryTurn: () => ({ fullStream: fullStream() }),
  }
  const toolRegistry = {
    get: (toolName: string) => ({
      schema: passthroughSchema,
      execute: async (input: Record<string, unknown>) => ({ toolName, input }),
    }),
    getDescriptor: () => null,
    listAvailable: (_ctx: unknown, allowList: string[] = []) =>
      allowList.map((name) => ({ name })),
    toAiTools: (_ctx: unknown, allowList: string[] = []) =>
      Object.fromEntries(allowList.map((name) => [name, { description: name }])),
  }
  const queryTurn = new QueryTurn(
    toolRegistry as any,
    new AgentTurnHistoryHelper(),
    modelRequestService as any
  )
  const snapshots: any[] = []
  const baseArgs = {
    provider: () => ({}) as any,
    model: 'test-model',
    toolContext: createQueryTurnToolContext() as any,
    onProviderTurnSnapshot: (snapshot: unknown) => snapshots.push(snapshot),
  }

  await queryTurn.executeQueryTurn({
    ...baseArgs,
    history: [{ role: 'user', content: 'run' }] as any[],
    systemPrompt: 'stable system',
    toolSchemaChars: { read_file: 100 },
    allowedTools: ['read_file'],
  })
  await queryTurn.executeQueryTurn({
    ...baseArgs,
    history: [{ role: 'user', content: 'run again' }] as any[],
    systemPrompt: 'changed system',
    toolSchemaChars: { list_dir: 200, read_file: 100 },
    allowedTools: ['read_file', 'list_dir'],
  })

  const prefixDiagnostic = snapshots
    .at(-1)
    ?.diagnostics.find((diagnostic: { code: string }) => diagnostic.code === 'cache-prefix-shape')

  assert.equal(prefixDiagnostic?.details?.prefixChanged, true)
  assert.deepEqual(prefixDiagnostic?.details?.prefixChangeReasons, ['system', 'tools'])
})

function createQueryTurnToolContext() {
  return {
    abortSignal: new AbortController().signal,
    sessionId: 'query/cache key',
    browserControlMode: 'code-first',
    browser: {
      isActive: () => false,
      captureScreenshot: async () => {
        throw new Error('browser capture is not configured for this test')
      },
      clickCoordinates: async () => {
        throw new Error('browser click is not configured for this test')
      },
      evaluateScript: async () => {
        throw new Error('browser evaluate is not configured for this test')
      },
    },
    codingSession: {
      recordToolResult: () => undefined,
      recordToolCallResult: () => undefined,
      recordToolCallFailure: () => undefined,
      getRedundantToolCallMessage: () => null,
      consumePendingAutoApprovalNotice: () => null,
      hasSessionToolCategoryApproval: () => false,
      grantSessionToolCategoryApproval: () => [],
      getToolSurfaceProfile: () => 'guided',
      setToolSurfaceProfile: () => 'guided',
      getRunProfile: () => 'auto',
      setRunProfile: () => 'auto',
      getWorkspaceRevisionHints: () => ({}),
      getWorkspaceExternallyTouchedPaths: () => [],
    },
    execution: null,
    getCurrentVisibleToolSurfaceProfile: () => null,
    hasWorkspaceRoot: () => true,
    isBrowserModeActive: () => false,
    log: {
      debug: () => undefined,
      error: () => undefined,
      info: () => undefined,
      warn: () => undefined,
    },
    role: { id: 'coder' },
  }
}
