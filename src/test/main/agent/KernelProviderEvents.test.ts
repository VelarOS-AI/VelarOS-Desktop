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
  completeProviderTurnSnapshot,
  type InterruptedStreamPartial,
  ProviderTurnEventReducer,
  ProviderTurnInterruptedToolError,
  QueryTurn,
  StreamConsumer,
} from '@velaros/agent-runtime'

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
    capturedRequest.providerOptions.openai.promptCacheKey,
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
