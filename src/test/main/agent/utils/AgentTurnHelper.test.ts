/**
 * @test-meta
 * title: 智能体轮次辅助逻辑
 * summary: 主进程 · 智能体：验证智能体轮次辅助逻辑的核心行为与回归场景。
 * area: main
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  AgentConnectionRetryHelper,
  AgentTurnHistoryHelper,
  buildKernelContextEpoch,
  isContextOverflowReplayUnsafe,
  type KernelContextEpoch,
  type KernelContextEpochClaim,
  KernelContextEpochGuard,
  KernelContextEpochStaleError,
  PromptCacheMinStableSystemChars,
  shouldRecoverEmptyStreamAsContextPressure,
  StreamTurn,
  TurnRunner,
  validateModelHistoryForProvider,
} from '@velaros/agent-runtime'
import { AppError } from '@velaros/core/error'
import { TimerScope } from '@velaros/core/utils/TimerScope'

interface AgentTurnHelperInspection {
  consumeAssistantStream(
    fullStream: AsyncIterable<any>,
    turnState: {
      turn: number
      hasToolUse: boolean
      accumulatedText: string
      hasVisibleOutput: boolean
    },
    args: {
      abortSignal: AbortSignal
      model: string
      idleReconnectDelayMs?: number
      idleStallTimeoutMs?: number
      contextPressure?: {
        percent: number
        usableContextWindow: number
      }
      requestFingerprint?: Record<string, unknown>
      executor: any
      events: any
      toolContext?: { locale: 'zh-CN' | 'en-US' }
    }
  ): Promise<any[]>
  isTransientConnectionError(error: AppError): boolean
  buildErrorFingerprint(error: any): string
  shouldRetryConnectionError(
    error: any,
    attempt: number,
    options: {
      abortSignal: AbortSignal
      hasVisibleOutput?: () => boolean
      hasToolUse?: () => boolean
    }
  ): boolean
  getRetryDelayMs(attempt: number, error?: unknown): number
  appendAssistantMessage(history: any[], assistantContent: any[]): void
  appendToolResultsToHistory(history: any[], executor: any): Promise<void>
  sanitizeHistoryForProvider(history: any[], phase: 'stream' | 'query', turn: Nullable<number>): any[]
}

function createInspector(): AgentTurnHelperInspection {
  return new TurnRunner({ get: () => null, getDescriptor: () => null } as any) as any
}

function createStreamTurnHarness(
  streams: Array<AsyncIterable<unknown>>,
  options: {
    toAiTools?: (ctx: any, allowList?: string[], options?: any) => Record<string, any>
  } = {}
) {
  const requests: any[] = []
  const toolRegistry = {
    get: () => null,
    getDescriptor: () => null,
    listAvailable: () => [],
    toAiTools: options.toAiTools ?? (() => ({})),
    estimateToolSerializedCharsByName: () => ({}),
  } as any
  const modelRequestService = {
    openAgentStreamTurn: (input: any) => {
      requests.push(input)
      const fullStream = streams.shift()
      if (!fullStream) throw new Error('unexpected stream request')
      return { fullStream }
    },
  } as any

  return {
    requests,
    streamTurn: new StreamTurn(
      toolRegistry,
      new AgentConnectionRetryHelper(),
      new AgentTurnHistoryHelper(),
      modelRequestService
    ),
  }
}

function createStreamTurnScenario(history: any[] = [{ role: 'user', content: 'continue' }]) {
  const abortController = new AbortController()
  const runtimeEvents: any[] = []
  const assistantRaw: any[] = []
  const textDeltas: string[] = []
  const toolStarts: any[] = []
  const enqueuedToolCalls: any[] = []
  const executor = {
    configureContextAttentionGuard: () => undefined,
    configureProviderTurnReducer: () => undefined,
    enqueue: (toolCallId: string, toolName: string, input: Record<string, unknown>) => {
      enqueuedToolCalls.push({ toolCallId, toolName, input })
    },
  }
  const events = {
    emitRuntime: (event: any) => runtimeEvents.push(event),
    emitAssistantRaw: (payload: any) => assistantRaw.push(payload),
    emitTextDelta: (text: string) => textDeltas.push(text),
    emitReasoningDelta: () => undefined,
    emitToolStart: (payload: any) => toolStarts.push(payload),
  }

  return {
    abortController,
    assistantRaw,
    enqueuedToolCalls,
    events,
    executor,
    history,
    runtimeEvents,
    textDeltas,
    toolStarts,
  }
}

async function* createEmptyStream(): AsyncIterable<unknown> {}

async function* createInterruptedPartialTextStream(): AsyncIterable<unknown> {
  yield {
    type: 'text-delta',
    text: 'partial ',
  }
  yield {
    type: 'error',
    error: Object.assign(new Error('unexpected EOF'), {
      code: 'UND_ERR_SOCKET',
    }),
  }
}

async function* createInterruptedPartialToolCallStream(): AsyncIterable<unknown> {
  yield {
    type: 'tool-call',
    toolCallId: 'partial-tool-1',
    toolName: 'read',
    input: { path: '/tmp/file.txt' },
  }
  yield {
    type: 'error',
    error: Object.assign(new Error('stream closed'), {
      code: 'UND_ERR_SOCKET',
    }),
  }
}

async function* createVisibleOutputThenContextOverflowStream(error: Error): AsyncIterable<unknown> {
  yield {
    type: 'text-delta',
    text: 'partial visible',
  }
  yield {
    type: 'error',
    error,
  }
}

async function* createTextStream(text: string): AsyncIterable<unknown> {
  yield {
    type: 'text-delta',
    text,
  }
}

async function* createDelayedTextStream(delayMs: number): AsyncIterable<unknown> {
  await TimerScope.sleep(delayMs)
  yield {
    type: 'text-delta',
    text: 'stream recovered',
  }
}

async function* createStalledStream(): AsyncIterable<unknown> {
  await new Promise<never>(() => undefined)
  yield { type: 'text-delta', text: 'unreachable' }
}

async function* createRawDeepSeekReasoningStream(): AsyncIterable<unknown> {
  yield {
    type: 'raw',
    rawValue: {
      choices: [
        {
          delta: {
            reasoning_content: '先分析问题。',
          },
        },
      ],
    },
  }
}

async function* createRawDeepSeekReasoningWithTextStream(): AsyncIterable<unknown> {
  yield* createRawDeepSeekReasoningStream()
  yield {
    type: 'text-delta',
    text: '最终回答。',
  }
}

async function* createRawOpenAiRefusalStream(): AsyncIterable<unknown> {
  yield {
    type: 'raw',
    rawValue: {
      choices: [
        {
          delta: {
            refusal: "I can't help with that.",
          },
        },
      ],
    },
  }
}

async function* createRawResponsesRefusalStream(): AsyncIterable<unknown> {
  yield {
    type: 'raw',
    rawValue: {
      type: 'response.refusal.delta',
      delta: "I can't help with that.",
    },
  }
}

async function* createRawResponsesReasoningStream(): AsyncIterable<unknown> {
  yield {
    type: 'raw',
    rawValue: {
      type: 'response.reasoning_summary_text.delta',
      delta: 'I am thinking.',
    },
  }
}

async function* createRawResponsesReasoningWithTextStream(): AsyncIterable<unknown> {
  yield* createRawResponsesReasoningStream()
  yield {
    type: 'text-delta',
    text: 'Final answer.',
  }
}

async function* createRawAnthropicTextStream(): AsyncIterable<unknown> {
  yield {
    type: 'raw',
    rawValue: {
      type: 'content_block_delta',
      delta: {
        type: 'text_delta',
        text: 'Hello from Anthropic.',
      },
    },
  }
}

async function* createRawAnthropicThinkingStream(): AsyncIterable<unknown> {
  yield {
    type: 'raw',
    rawValue: {
      type: 'content_block_delta',
      delta: {
        type: 'thinking_delta',
        thinking: 'I am thinking.',
      },
    },
  }
}

async function* createRawAnthropicThinkingWithTextStream(): AsyncIterable<unknown> {
  yield* createRawAnthropicThinkingStream()
  yield {
    type: 'text-delta',
    text: 'Final answer.',
  }
}

async function* createRawAndSdkTextStream(): AsyncIterable<unknown> {
  yield {
    type: 'raw',
    rawValue: {
      choices: [
        {
          delta: {
            content: 'Hello',
          },
        },
      ],
    },
  }
  yield {
    type: 'text-delta',
    text: 'Hello',
  }
}

async function* createTextToolTextStream(): AsyncIterable<unknown> {
  yield {
    type: 'text-delta',
    text: '缺少 maxChars 参数，',
  }
  yield {
    type: 'tool-call',
    toolCallId: 'read-1',
    toolName: 'read',
    input: { path: '/tmp/tool_map.txt', maxChars: 2000 },
  }
  yield {
    type: 'text-delta',
    text: ' payload:',
  }
}

async function* createMetadataOnlyStream(): AsyncIterable<unknown> {
  yield { type: 'start' }
  yield {
    type: 'finish',
    finishReason: 'length',
    rawFinishReason: 'length',
    totalUsage: {
      outputTokens: 32,
      reasoningTokens: 32,
    },
  }
}

async function* createCacheUsageMetadataOnlyStream(): AsyncIterable<unknown> {
  yield { type: 'start' }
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
  }
}

async function* createLowPressureStopEmptyStream(): AsyncIterable<unknown> {
  yield { type: 'start' }
  yield { type: 'start-step' }
  yield {
    type: 'raw',
    rawValue: {
      choices: [
        {
          delta: {
            role: 'assistant',
            content: '',
          },
        },
      ],
    },
  }
  yield { type: 'text-start' }
  yield { type: 'text-end' }
  yield {
    type: 'raw',
    rawValue: {
      choices: [
        {
          delta: {
            role: 'assistant',
            content: '',
          },
        },
      ],
      service_tier: 'default',
      usage: {
        prompt_tokens: 52_581,
        completion_tokens: 2,
        total_tokens: 52_583,
      },
    },
  }
  yield {
    type: 'finish-step',
    finishReason: 'stop',
    rawFinishReason: 'stop',
    usage: {
      inputTokens: 52_581,
      outputTokens: 2,
      totalTokens: 52_583,
    },
  }
  yield {
    type: 'finish',
    finishReason: 'stop',
    rawFinishReason: 'stop',
    totalUsage: {
      inputTokens: 52_581,
      outputTokens: 2,
      totalTokens: 52_583,
    },
  }
}

async function* createHighPressureMetadataOnlyStream(): AsyncIterable<unknown> {
  yield { type: 'start' }
  yield {
    type: 'finish',
    finishReason: 'stop',
    rawFinishReason: 'stop',
    totalUsage: {
      inputTokens: 180_000,
      outputTokens: 2,
      totalTokens: 180_002,
    },
  }
}

test('TurnRunner recognizes nested AI retry connection failures', () => {
  const inspector = createInspector()
  const socketError = Object.assign(new Error('other side closed'), {
    code: 'UND_ERR_SOCKET',
  })
  const apiError = Object.assign(new Error('Cannot connect to API: other side closed'), {
    name: 'AI_APICallError',
    cause: socketError,
  })
  const retryError = Object.assign(
    new Error('Failed after 3 attempts. Last error: Cannot connect to API: other side closed'),
    {
      name: 'AI_RetryError',
      lastError: apiError,
      errors: [apiError],
    }
  )

  assert.equal(inspector.isTransientConnectionError(AppError.from(retryError)), true)
})

test('TurnRunner retries undici terminated socket failures', () => {
  const inspector = createInspector()
  const socketError = Object.assign(new Error('other side closed'), {
    code: 'UND_ERR_SOCKET',
  })
  const terminatedError = Object.assign(new TypeError('terminated'), {
    cause: socketError,
  })

  assert.equal(inspector.isTransientConnectionError(AppError.from(terminatedError)), true)
  assert.equal(
    inspector.shouldRetryConnectionError(terminatedError, 1, {
      abortSignal: new AbortController().signal,
    }),
    true
  )
})

test('TurnRunner does not retry transient stream failures after visible output', () => {
  const inspector = createInspector()
  const socketError = Object.assign(new Error('other side closed'), {
    code: 'UND_ERR_SOCKET',
  })
  const terminatedError = Object.assign(new TypeError('terminated'), {
    cause: socketError,
  })
  const staleVisibleOutputOverride = {
    abortSignal: new AbortController().signal,
    allowRetryAfterVisibleOutput: true,
    hasVisibleOutput: () => true,
    hasToolUse: () => false,
  } as any

  assert.equal(
    inspector.shouldRetryConnectionError(terminatedError, 1, staleVisibleOutputOverride),
    false
  )
})

test('TurnRunner still does not retry after a tool call was emitted', () => {
  const inspector = createInspector()
  const socketError = Object.assign(new Error('other side closed'), {
    code: 'UND_ERR_SOCKET',
  })
  const terminatedError = Object.assign(new TypeError('terminated'), {
    cause: socketError,
  })

  assert.equal(
    inspector.shouldRetryConnectionError(terminatedError, 1, {
      abortSignal: new AbortController().signal,
      hasVisibleOutput: () => true,
      hasToolUse: () => true,
    }),
    false
  )
})

test('StreamTurn recovers an interrupted stream after partial text without replaying visible output', async () => {
  const { requests, streamTurn } = createStreamTurnHarness([
    createInterruptedPartialTextStream(),
    createTextStream('continued'),
  ])
  const scenario = createStreamTurnScenario()

  const result = await streamTurn.executeStreamTurn({
    provider: () => ({}) as any,
    model: 'test-model',
    systemPrompt: 'You are concise.',
    history: scenario.history,
    toolContext: {
      abortSignal: scenario.abortController.signal,
      codingSession: {
        getWorkspaceRevisionHints: () => ({}),
        getWorkspaceExternallyTouchedPaths: () => [],
      },
      sessionId: 'stream-recovery-test',
    } as any,
    executor: scenario.executor,
    events: scenario.events,
    abortSignal: scenario.abortController.signal,
    turn: 1,
  })

  assert.equal(result.hasToolUse, false)
  assert.deepEqual(scenario.textDeltas, ['partial ', 'continued'])
  assert.equal(requests.length, 2)
  assert.equal(scenario.history.length, 4)
  assert.deepEqual(scenario.history[0], { role: 'user', content: 'continue' })
  assert.deepEqual(scenario.history[1], {
    role: 'assistant',
    content: [{ type: 'text', text: 'partial ' }],
  })
  assert.equal(scenario.history[2]?.role, 'system')
  assert.deepEqual(scenario.history[2]?.velarosInternal, { kind: 'follow-up' })
  assert.match(String(scenario.history[2]?.content), /Do not repeat/)
  assert.deepEqual(scenario.history[3], {
    role: 'assistant',
    content: [{ type: 'text', text: 'continued' }],
  })
  assert.match(String(requests[1]?.messages.at(-1)?.content), /Do not repeat/)
  assert.deepEqual(scenario.assistantRaw.at(-1)?.content, [
    { type: 'text', text: 'continued' },
  ])
})

test('StreamTurn retries a reasoning-only final answer with a visible-answer follow-up', async () => {
  const { requests, streamTurn } = createStreamTurnHarness([
    createRawDeepSeekReasoningStream(),
    createTextStream('visible reply'),
  ])
  const scenario = createStreamTurnScenario()

  const result = await streamTurn.executeStreamTurn({
    provider: () => ({}) as any,
    model: 'test-model',
    systemPrompt: 'You are concise.',
    history: scenario.history,
    toolContext: {
      abortSignal: scenario.abortController.signal,
      codingSession: {
        getWorkspaceRevisionHints: () => ({}),
        getWorkspaceExternallyTouchedPaths: () => [],
      },
      sessionId: 'reasoning-only-retry-test',
    } as any,
    executor: scenario.executor,
    events: scenario.events,
    abortSignal: scenario.abortController.signal,
    turn: 1,
  })

  assert.equal(result.hasToolUse, false)
  assert.deepEqual(scenario.textDeltas, ['visible reply'])
  assert.equal(requests.length, 2)
  assert.equal(scenario.history.length, 3)
  assert.deepEqual(scenario.history[0], { role: 'user', content: 'continue' })
  assert.equal(scenario.history[1]?.role, 'system')
  assert.deepEqual(scenario.history[1]?.velarosInternal, { kind: 'follow-up' })
  assert.match(String(scenario.history[1]?.content), /reasoning-only/i)
  assert.match(String(scenario.history[1]?.content), /visible answer/i)
  assert.deepEqual(scenario.history[2], {
    role: 'assistant',
    content: [{ type: 'text', text: 'visible reply' }],
  })
  assert.match(String(requests[1]?.messages.at(-1)?.content), /visible answer/i)
})

test('StreamTurn passes a neutral session prompt cache key through provider options', async () => {
  const { requests, streamTurn } = createStreamTurnHarness([
    createTextStream('cached response'),
  ])
  const scenario = createStreamTurnScenario()

  await streamTurn.executeStreamTurn({
    provider: () => ({}) as any,
    model: 'test-model',
    modelRequestOptions: {
      providerOptions: {
        openai: { reasoningEffort: 'medium' },
        anthropic: { cacheControl: { type: 'ephemeral' } },
      },
    },
    systemPrompt: 'You are concise.',
    history: scenario.history,
    toolContext: {
      abortSignal: scenario.abortController.signal,
      codingSession: {
        getWorkspaceRevisionHints: () => ({}),
        getWorkspaceExternallyTouchedPaths: () => [],
      },
      sessionId: 'stream/cache key',
    } as any,
    executor: scenario.executor,
    events: scenario.events,
    abortSignal: scenario.abortController.signal,
    turn: 1,
  })

  const providerOptions = requests[0]?.providerOptions as Record<string, any>
  assert.equal(providerOptions.openai.reasoningEffort, 'medium')
  assert.match(providerOptions.velaros.promptCacheKey, /^session-stream-cache-key-[a-f0-9]{8}$/)
  assert.deepEqual(providerOptions.anthropic, { cacheControl: { type: 'ephemeral' } })
})

test('StreamTurn snapshots provider-visible tools after request-time recall_context injection', async () => {
  const providerSnapshots: any[] = []
  const { requests, streamTurn } = createStreamTurnHarness(
    [createTextStream('provider tools captured')],
    {
      toAiTools: (_ctx, allowList) =>
        Object.fromEntries((allowList ?? []).map((toolName) => [toolName, {}])),
    }
  )
  const scenario = createStreamTurnScenario()

  await streamTurn.executeStreamTurn({
    provider: () => ({}) as any,
    model: 'test-model',
    systemPrompt: 'You are concise.',
    history: scenario.history,
    toolContext: {
      abortSignal: scenario.abortController.signal,
      codingSession: {
        getWorkspaceRevisionHints: () => ({}),
        getWorkspaceExternallyTouchedPaths: () => [],
      },
      sessionId: 'provider-tool-snapshot-test',
    } as any,
    executor: scenario.executor,
    events: scenario.events,
    abortSignal: scenario.abortController.signal,
    turn: 1,
    allowTools: ['read_file'],
    onProviderTurnSnapshot: (snapshot: any) => providerSnapshots.push(snapshot),
  })

  assert.deepEqual(Object.keys(requests[0]?.tools ?? {}).sort(), [
    'read_file',
    'recall_context',
  ])
  assert.deepEqual(providerSnapshots[0]?.request?.availableToolNames, [
    'read_file',
    'recall_context',
  ])
})

test('StreamTurn compares prefix shape from the full system prompt when cache split uses leading messages', async () => {
  const { streamTurn } = createStreamTurnHarness([
    createTextStream('first'),
    createTextStream('second'),
  ])
  const snapshots: any[] = []
  const stableSystemA = `A ${'stable '.repeat(Math.ceil(PromptCacheMinStableSystemChars / 7) + 4)}`
  const stableSystemB = `B ${'stable '.repeat(Math.ceil(PromptCacheMinStableSystemChars / 7) + 4)}`
  const createArgs = (systemPrompt: string, content: string) => {
    const scenario = createStreamTurnScenario([{ role: 'user', content }])
    return {
      provider: () => ({}) as any,
      model: 'test-model',
      systemPrompt,
      stableCutoff: systemPrompt.length,
      history: scenario.history,
      toolContext: {
        abortSignal: scenario.abortController.signal,
        codingSession: {
          getWorkspaceRevisionHints: () => ({}),
          getWorkspaceExternallyTouchedPaths: () => [],
        },
        sessionId: 'stream-prefix-cache-split',
      } as any,
      executor: scenario.executor,
      events: scenario.events,
      abortSignal: scenario.abortController.signal,
      turn: 1,
      onProviderTurnSnapshot: (snapshot: unknown) => snapshots.push(snapshot),
    }
  }

  await streamTurn.executeStreamTurn(createArgs(stableSystemA, 'first turn'))
  await streamTurn.executeStreamTurn(createArgs(stableSystemB, 'second turn'))

  const prefixDiagnostic = snapshots
    .at(-1)
    ?.diagnostics.find((diagnostic: { code: string }) => diagnostic.code === 'cache-prefix-shape')

  assert.equal(prefixDiagnostic?.details?.prefixChanged, true)
  assert.deepEqual(prefixDiagnostic?.details?.prefixChangeReasons, ['system'])
})

test('StreamTurn snapshots context epoch when provider request fails before stream opens', async () => {
  const snapshots: any[] = []
  const toolRegistry = {
    get: () => null,
    getDescriptor: () => null,
    listAvailable: () => [],
    toAiTools: () => ({}),
    estimateToolSerializedCharsByName: () => ({}),
  } as any
  const streamTurn = new StreamTurn(
    toolRegistry,
    new AgentConnectionRetryHelper(),
    new AgentTurnHistoryHelper(),
    {
      openAgentStreamTurn: () => {
        throw new Error('stream open failed')
      },
    } as any
  )
  const scenario = createStreamTurnScenario()

  await assert.rejects(
    streamTurn.executeStreamTurn({
      provider: () => ({}) as any,
      model: 'test-model',
      systemPrompt: 'You are concise.',
      history: scenario.history,
      toolContext: {
        abortSignal: scenario.abortController.signal,
        codingSession: {
          getWorkspaceRevisionHints: () => ({}),
          getWorkspaceExternallyTouchedPaths: () => [],
        },
        sessionId: 'stream-open-failure-test',
      } as any,
      executor: scenario.executor,
      events: scenario.events,
      abortSignal: scenario.abortController.signal,
      turn: 1,
      onProviderTurnSnapshot: (snapshot: unknown) => snapshots.push(snapshot),
    }),
    /stream open failed/
  )

  const diagnostics = snapshots[0]?.diagnostics ?? []
  const contextEpoch = diagnostics.find((diagnostic: { code: string }) =>
    diagnostic.code === 'context-epoch'
  )
  const prefixShape = diagnostics.find((diagnostic: { code: string }) =>
    diagnostic.code === 'cache-prefix-shape'
  )

  assert.equal(contextEpoch?.details?.sessionId, 'stream-open-failure-test')
  assert.equal(contextEpoch?.details?.phase, 'stream')
  assert.equal(contextEpoch?.details?.model, 'test-model')
  assert.ok(prefixShape, 'expected prefix shape diagnostic to be retained')
})

test('StreamTurn rejects stale context epochs before opening the provider request', async () => {
  let opened = false
  const claims: KernelContextEpoch[] = []
  const toolRegistry = {
    get: () => null,
    getDescriptor: () => null,
    listAvailable: () => [],
    toAiTools: () => ({}),
    estimateToolSerializedCharsByName: () => ({}),
  } as any
  const streamTurn = new StreamTurn(
    toolRegistry,
    new AgentConnectionRetryHelper(),
    new AgentTurnHistoryHelper(),
    {
      openAgentStreamTurn: () => {
        opened = true
        throw new Error('provider should not open')
      },
    } as any
  )
  const scenario = createStreamTurnScenario()
  const contextEpochGuard = {
    claim: (epoch: KernelContextEpoch): KernelContextEpochClaim => {
      claims.push(epoch)
      return { key: `${epoch.sessionId}:${epoch.phase}`, revision: 1, epoch }
    },
    assertCurrent: (claim: KernelContextEpochClaim): void => {
      throw new KernelContextEpochStaleError(claim, 2)
    },
  }

  await assert.rejects(
    streamTurn.executeStreamTurn({
      provider: () => ({}) as any,
      model: 'test-model',
      systemPrompt: 'You are concise.',
      history: scenario.history,
      toolContext: {
        abortSignal: scenario.abortController.signal,
        codingSession: {
          getWorkspaceRevisionHints: () => ({}),
          getWorkspaceExternallyTouchedPaths: () => [],
        },
        sessionId: 'stream-stale-epoch-test',
      } as any,
      executor: scenario.executor,
      events: scenario.events,
      abortSignal: scenario.abortController.signal,
      turn: 1,
      contextEpochGuard: contextEpochGuard as any,
    }),
    KernelContextEpochStaleError
  )

  assert.equal(opened, false)
  assert.equal(claims[0]?.sessionId, 'stream-stale-epoch-test')
})

test('StreamTurn rejects active provider chunks after a newer context epoch claim', async () => {
  const guard = new KernelContextEpochGuard()
  async function* fullStream() {
    yield { type: 'text-delta', text: 'first' } as any
    guard.claim(buildKernelContextEpoch({
      sessionId: 'stream-active-stale-epoch-test',
      phase: 'stream',
      turn: 1,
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
  const { streamTurn } = createStreamTurnHarness([fullStream()])
  const scenario = createStreamTurnScenario()

  await assert.rejects(
    streamTurn.executeStreamTurn({
      provider: () => ({}) as any,
      model: 'test-model',
      systemPrompt: 'You are concise.',
      history: scenario.history,
      toolContext: {
        abortSignal: scenario.abortController.signal,
        codingSession: {
          getWorkspaceRevisionHints: () => ({}),
          getWorkspaceExternallyTouchedPaths: () => [],
        },
        sessionId: 'stream-active-stale-epoch-test',
      } as any,
      executor: scenario.executor,
      events: scenario.events,
      abortSignal: scenario.abortController.signal,
      turn: 1,
      contextEpochGuard: guard,
    }),
    KernelContextEpochStaleError
  )

  assert.deepEqual(scenario.textDeltas, ['first'])
})

test('StreamTurn marks context overflow after visible output as replay-unsafe', async () => {
  const overflow = Object.assign(
    new Error('This model maximum context length is 128000 tokens'),
    {
      code: 'context_length_exceeded',
    }
  )
  const { streamTurn } = createStreamTurnHarness([
    createVisibleOutputThenContextOverflowStream(overflow),
  ])
  const scenario = createStreamTurnScenario()

  await assert.rejects(
    streamTurn.executeStreamTurn({
      provider: () => ({}) as any,
      model: 'test-model',
      systemPrompt: 'You are concise.',
      history: scenario.history,
      toolContext: {
        abortSignal: scenario.abortController.signal,
        codingSession: {
          getWorkspaceRevisionHints: () => ({}),
          getWorkspaceExternallyTouchedPaths: () => [],
        },
        sessionId: 'unsafe-overflow-test',
      } as any,
      executor: scenario.executor,
      events: scenario.events,
      abortSignal: scenario.abortController.signal,
      turn: 1,
    }),
    (error) =>
      error instanceof AppError &&
      error.code === 'context_length_exceeded' &&
      isContextOverflowReplayUnsafe(error)
  )

  assert.deepEqual(scenario.textDeltas, ['partial visible'])
})

test('StreamTurn recovers an interrupted partial tool call without executing it', async () => {
  const { requests, streamTurn } = createStreamTurnHarness([
    createInterruptedPartialToolCallStream(),
    createTextStream('recovered'),
  ])
  const scenario = createStreamTurnScenario()

  const result = await streamTurn.executeStreamTurn({
    provider: () => ({}) as any,
    model: 'test-model',
    systemPrompt: 'You can call tools.',
    history: scenario.history,
    toolContext: {
      abortSignal: scenario.abortController.signal,
      codingSession: {
        getWorkspaceRevisionHints: () => ({}),
        getWorkspaceExternallyTouchedPaths: () => [],
      },
      sessionId: 'partial-tool-recovery-test',
    } as any,
    executor: scenario.executor,
    events: scenario.events,
    abortSignal: scenario.abortController.signal,
    turn: 1,
  })

  assert.equal(result.hasToolUse, false)
  assert.deepEqual(scenario.textDeltas, ['recovered'])
  assert.deepEqual(scenario.enqueuedToolCalls, [])
  assert.deepEqual(scenario.toolStarts, [])
  assert.equal(requests.length, 2)
  assert.equal(scenario.history[1]?.role, 'system')
  assert.match(String(scenario.history[1]?.content), /fresh complete tool call/)
  assert.match(String(requests[1]?.messages.at(-1)?.content), /fresh complete tool call/)
  assert.deepEqual(scenario.history.at(-1), {
    role: 'assistant',
    content: [{ type: 'text', text: 'recovered' }],
  })
})

test('TurnRunner rejects empty assistant streams instead of completing silently', async () => {
  const inspector = createInspector()
  let capturedError: unknown

  await assert.rejects(
    () =>
      inspector.consumeAssistantStream(
        createEmptyStream(),
        {
          turn: 1,
          hasToolUse: false,
          accumulatedText: '',
          hasVisibleOutput: false,
        },
        {
          abortSignal: new AbortController().signal,
          model: 'test-model',
          executor: {},
          events: {},
        }
      ),
    (error) => {
      capturedError = error
      return (
        error instanceof AppError &&
        error.code === 'MODEL_EMPTY_RESPONSE' &&
        error.context?.source === 'stream-empty-before-first-chunk'
      )
    }
  )

  assert.equal(
    inspector.shouldRetryConnectionError(capturedError, 1, {
      abortSignal: new AbortController().signal,
      hasVisibleOutput: () => false,
      hasToolUse: () => false,
    }),
    true
  )
})

test('TurnRunner emits reconnecting while the model stream is idle before the next chunk', async () => {
  const inspector = createInspector()
  const runtimeEvents: any[] = []
  const textDeltas: string[] = []

  const content = await inspector.consumeAssistantStream(
    createDelayedTextStream(25),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      model: 'test-model',
      idleReconnectDelayMs: 5,
      executor: {},
      events: {
        emitRuntime: (event: any) => runtimeEvents.push(event),
        emitTextDelta: (text: string) => textDeltas.push(text),
      },
    }
  )

  assert.ok(runtimeEvents.some((event) => event.kind === 'reconnecting'))
  assert.ok(
    runtimeEvents.some((event) => event.kind === 'phase' && event.teamPhase === 'executing')
  )
  assert.deepEqual(textDeltas, ['stream recovered'])
  assert.deepEqual(content, [{ type: 'text', text: 'stream recovered' }])
})

test('TurnRunner fails a provider stream that stays stalled past the idle timeout', async () => {
  const inspector = createInspector()

  const result = await Promise.race([
    inspector.consumeAssistantStream(
      createStalledStream(),
      {
        turn: 1,
        hasToolUse: false,
        accumulatedText: '',
        hasVisibleOutput: false,
      },
      {
        abortSignal: new AbortController().signal,
        model: 'test-model',
        idleStallTimeoutMs: 10,
        executor: {},
        events: {},
      }
    ).then(
      () => null,
      (error) => error
    ),
    TimerScope.sleep(60).then(() => new Error('stream stall guard did not fire')),
  ])

  assert.ok(result instanceof AppError)
  assert.equal(result.code, 'MODEL_STREAM_STALLED')
  assert.equal(result.context?.source, 'stream-idle-stall')
})

test('TurnRunner maps DeepSeek raw reasoning_content into reasoning deltas', async () => {
  const inspector = createInspector()
  const reasoningDeltas: string[] = []

  const content = await inspector.consumeAssistantStream(
    createRawDeepSeekReasoningWithTextStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      model: 'test-model',
      executor: {},
      events: {
        emitReasoningDelta: ({ text }: { text: string }) => {
          reasoningDeltas.push(text)
        },
        emitTextDelta: () => undefined,
      },
    }
  )

  assert.deepEqual(content, [
    { type: 'reasoning', text: '先分析问题。' },
    { type: 'text', text: '最终回答。' },
  ])
  assert.deepEqual(reasoningDeltas, ['先分析问题。'])
})

test('TurnRunner maps OpenAI responses reasoning summary raw chunks', async () => {
  const inspector = createInspector()
  const reasoningDeltas: string[] = []

  const content = await inspector.consumeAssistantStream(
    createRawResponsesReasoningWithTextStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      model: 'test-model',
      executor: {},
      events: {
        emitReasoningDelta: ({ text }: { text: string }) => {
          reasoningDeltas.push(text)
        },
        emitTextDelta: () => undefined,
      },
    }
  )

  assert.deepEqual(content, [
    { type: 'reasoning', text: 'I am thinking.' },
    { type: 'text', text: 'Final answer.' },
  ])
  assert.deepEqual(reasoningDeltas, ['I am thinking.'])
})

test('TurnRunner maps Anthropic raw thinking deltas', async () => {
  const inspector = createInspector()
  const reasoningDeltas: string[] = []

  const content = await inspector.consumeAssistantStream(
    createRawAnthropicThinkingWithTextStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      model: 'test-model',
      executor: {},
      events: {
        emitReasoningDelta: ({ text }: { text: string }) => {
          reasoningDeltas.push(text)
        },
        emitTextDelta: () => undefined,
      },
    }
  )

  assert.deepEqual(content, [
    { type: 'reasoning', text: 'I am thinking.' },
    { type: 'text', text: 'Final answer.' },
  ])
  assert.deepEqual(reasoningDeltas, ['I am thinking.'])
})

test('TurnRunner rejects reasoning-only streams as empty visible answers', async () => {
  const inspector = createInspector()
  const reasoningDeltas: string[] = []

  await assert.rejects(
    () =>
      inspector.consumeAssistantStream(
        createRawDeepSeekReasoningStream(),
        {
          turn: 1,
          hasToolUse: false,
          accumulatedText: '',
          hasVisibleOutput: false,
        },
        {
          abortSignal: new AbortController().signal,
          model: 'test-model',
          executor: {},
          events: {
            emitReasoningDelta: ({ text }: { text: string }) => {
              reasoningDeltas.push(text)
            },
          },
        }
      ),
    (error) =>
      error instanceof AppError &&
      error.code === 'MODEL_EMPTY_RESPONSE' &&
      error.context?.source === 'stream-empty-response'
  )

  assert.deepEqual(reasoningDeltas, ['先分析问题。'])
})

test('TurnRunner uses Anthropic raw text deltas as visible fallback text', async () => {
  const inspector = createInspector()
  const textDeltas: string[] = []

  const content = await inspector.consumeAssistantStream(
    createRawAnthropicTextStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      model: 'test-model',
      executor: {},
      events: {
        emitTextDelta: (text: string) => {
          textDeltas.push(text)
        },
      },
    }
  )

  assert.deepEqual(content, [{ type: 'text', text: 'Hello from Anthropic.' }])
  assert.deepEqual(textDeltas, ['Hello from Anthropic.'])
})

test('TurnRunner uses raw OpenAI chat refusals as visible fallback text', async () => {
  const inspector = createInspector()
  const textDeltas: string[] = []

  const content = await inspector.consumeAssistantStream(
    createRawOpenAiRefusalStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      model: 'test-model',
      executor: {},
      events: {
        emitTextDelta: (text: string) => {
          textDeltas.push(text)
        },
      },
    }
  )

  assert.deepEqual(content, [{ type: 'text', text: "I can't help with that." }])
  assert.deepEqual(textDeltas, ["I can't help with that."])
})

test('TurnRunner uses raw OpenAI responses refusals as visible fallback text', async () => {
  const inspector = createInspector()
  const textDeltas: string[] = []

  const content = await inspector.consumeAssistantStream(
    createRawResponsesRefusalStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      model: 'test-model',
      executor: {},
      events: {
        emitTextDelta: (text: string) => {
          textDeltas.push(text)
        },
      },
    }
  )

  assert.deepEqual(content, [{ type: 'text', text: "I can't help with that." }])
  assert.deepEqual(textDeltas, ["I can't help with that."])
})

test('TurnRunner does not duplicate raw text that the SDK already emitted', async () => {
  const inspector = createInspector()
  const textDeltas: string[] = []

  const content = await inspector.consumeAssistantStream(
    createRawAndSdkTextStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      model: 'test-model',
      executor: {},
      events: {
        emitTextDelta: (text: string) => {
          textDeltas.push(text)
        },
      },
    }
  )

  assert.deepEqual(content, [{ type: 'text', text: 'Hello' }])
  assert.deepEqual(textDeltas, ['Hello'])
})

test('TurnRunner delays tool execution until same-step trailing text has streamed', async () => {
  const inspector = createInspector()
  const emitted: string[] = []
  const enqueued: string[] = []

  const content = await inspector.consumeAssistantStream(
    createTextToolTextStream(),
    {
      turn: 1,
      hasToolUse: false,
      accumulatedText: '',
      hasVisibleOutput: false,
    },
    {
      abortSignal: new AbortController().signal,
      model: 'test-model',
      executor: {
        enqueue: (toolCallId: string) => {
          enqueued.push(toolCallId)
          emitted.push(`enqueue:${toolCallId}`)
        },
      },
      events: {
        emitTextDelta: (text: string) => {
          emitted.push(`text:${text}`)
        },
        emitRuntime: (event: { kind?: string }) => {
          emitted.push(`runtime:${event.kind}`)
        },
        emitToolStart: (payload: { toolCallId: string }) => {
          emitted.push(`tool:${payload.toolCallId}`)
        },
      },
    }
  )

  assert.deepEqual(emitted, [
    'text:缺少 maxChars 参数，',
    'text: payload:',
    'runtime:phase',
    'tool:read-1',
    'enqueue:read-1',
  ])
  assert.deepEqual(enqueued, ['read-1'])
  assert.deepEqual(content, [
    { type: 'text', text: '缺少 maxChars 参数， payload:' },
    {
      type: 'tool-call',
      toolCallId: 'read-1',
      toolName: 'read',
      input: { path: '/tmp/tool_map.txt', maxChars: 2000 },
    },
  ])
})

test('TurnRunner rejects non-displayable provider streams in the current locale', async () => {
  const inspector = createInspector()

  await assert.rejects(
    () =>
      inspector.consumeAssistantStream(
        createMetadataOnlyStream(),
        {
          turn: 1,
          hasToolUse: false,
          accumulatedText: '',
          hasVisibleOutput: false,
        },
        {
          abortSignal: new AbortController().signal,
          model: 'test-model',
          executor: {},
          events: {
            emitTextDelta: () => undefined,
          },
        }
      ),
    (error) =>
      error instanceof AppError &&
      error.code === 'MODEL_EMPTY_RESPONSE' &&
      /模型服务返回了空内容响应/.test(error.message) &&
      !/model service returned an empty response/i.test(error.message) &&
      /长度限制/.test(error.message)
  )
})

test('TurnRunner rejects low-pressure stop empty streams instead of completing the turn', async () => {
  const inspector = createInspector()
  const requestFingerprint = {
    id: 'fingerprint-1',
    missingHistoryToolNames: ['ws_read'],
  }
  let capturedError: unknown

  await assert.rejects(
    () =>
      inspector.consumeAssistantStream(
        createLowPressureStopEmptyStream(),
        {
          turn: 2,
          hasToolUse: false,
          accumulatedText: '',
          hasVisibleOutput: false,
        },
        {
          abortSignal: new AbortController().signal,
          model: 'ultra',
          contextPressure: {
            percent: 30,
            usableContextWindow: 180_000,
          },
          requestFingerprint,
          executor: {},
          events: {
            emitTextDelta: () => undefined,
          },
        }
      ),
    (error) => {
      capturedError = error
      return (
        error instanceof AppError &&
        error.code === 'MODEL_EMPTY_RESPONSE' &&
        error.context?.source === 'stream-empty-response' &&
        error.context?.inputTokens === 52_581 &&
        error.context?.outputTokens === 2 &&
        error.context?.requestFingerprint === requestFingerprint
      )
    }
  )

  assert.equal(
    inspector.shouldRetryConnectionError(capturedError, 1, {
      abortSignal: new AbortController().signal,
      hasVisibleOutput: () => false,
      hasToolUse: () => false,
    }),
    false
  )
})

test('TurnRunner rejects non-displayable provider streams in English only for English locale', async () => {
  const inspector = createInspector()

  await assert.rejects(
    () =>
      inspector.consumeAssistantStream(
        createMetadataOnlyStream(),
        {
          turn: 1,
          hasToolUse: false,
          accumulatedText: '',
          hasVisibleOutput: false,
        },
        {
          abortSignal: new AbortController().signal,
          model: 'test-model',
          executor: {},
          toolContext: { locale: 'en-US' },
          events: {
            emitTextDelta: () => undefined,
          },
        }
      ),
    (error) =>
      error instanceof AppError &&
      error.code === 'MODEL_EMPTY_RESPONSE' &&
      /model service returned an empty response/i.test(error.message) &&
      !/模型服务返回了空内容响应/.test(error.message)
  )
})

test('TurnRunner emits provider usage telemetry even for metadata-only streams', async () => {
  const inspector = createInspector()
  const runtimeEvents: Array<{ kind?: string; outputTokens?: LooseOptional<number> }> = []

  await assert.rejects(
    () =>
      inspector.consumeAssistantStream(
        createMetadataOnlyStream(),
        {
          turn: 1,
          hasToolUse: false,
          accumulatedText: '',
          hasVisibleOutput: false,
        },
        {
          abortSignal: new AbortController().signal,
          model: 'test-model',
          executor: {},
          events: {
            emitTextDelta: () => undefined,
            emitRuntime: (event: { kind?: string; outputTokens?: LooseOptional<number> }) => {
              runtimeEvents.push(event)
            },
          },
        }
      ),
    (error) => error instanceof AppError && error.code === 'MODEL_EMPTY_RESPONSE'
  )

  assert.equal(runtimeEvents.length, 1)
  assert.equal(runtimeEvents[0]?.kind, 'usage-telemetry')
  assert.equal(runtimeEvents[0]?.outputTokens, 32)
})

test('TurnRunner exposes clamped visible output usage telemetry', async () => {
  async function* streamWithReasoningHeavyUsage(): AsyncIterable<unknown> {
    yield { type: 'start' }
    yield {
      type: 'finish',
      finishReason: 'length',
      rawFinishReason: 'length',
      totalUsage: {
        outputTokens: 4,
        outputTokensDetails: {
          reasoningTokens: 10,
        },
      },
    }
  }

  const inspector = createInspector()
  const runtimeEvents: Array<{
    kind?: string
    outputTokens?: LooseOptional<number>
    reasoningTokens?: LooseOptional<number>
    visibleOutputTokens?: LooseOptional<number>
  }> = []

  await assert.rejects(
    () =>
      inspector.consumeAssistantStream(
        streamWithReasoningHeavyUsage(),
        {
          turn: 1,
          hasToolUse: false,
          accumulatedText: '',
          hasVisibleOutput: false,
        },
        {
          abortSignal: new AbortController().signal,
          model: 'test-model',
          executor: {},
          events: {
            emitTextDelta: () => undefined,
            emitRuntime: (event: {
              kind?: string
              outputTokens?: LooseOptional<number>
              reasoningTokens?: LooseOptional<number>
              visibleOutputTokens?: LooseOptional<number>
            }) => {
              runtimeEvents.push(event)
            },
          },
        }
      ),
    (error) => error instanceof AppError && error.code === 'MODEL_EMPTY_RESPONSE'
  )

  assert.equal(runtimeEvents[0]?.kind, 'usage-telemetry')
  assert.equal(runtimeEvents[0]?.outputTokens, 4)
  assert.equal(runtimeEvents[0]?.reasoningTokens, 10)
  assert.equal(runtimeEvents[0]?.visibleOutputTokens, 0)
})

test('TurnRunner splits cache read and write usage telemetry', async () => {
  const inspector = createInspector()
  const runtimeEvents: Array<{
    kind?: string
    cachedInputTokens?: LooseOptional<number>
    cacheReadInputTokens?: LooseOptional<number>
    cacheWriteInputTokens?: LooseOptional<number>
  }> = []

  await assert.rejects(
    () =>
      inspector.consumeAssistantStream(
        createCacheUsageMetadataOnlyStream(),
        {
          turn: 1,
          hasToolUse: false,
          accumulatedText: '',
          hasVisibleOutput: false,
        },
        {
          abortSignal: new AbortController().signal,
          model: 'test-model',
          executor: {},
          events: {
            emitTextDelta: () => undefined,
            emitRuntime: (event: {
              kind?: string
              cachedInputTokens?: LooseOptional<number>
              cacheReadInputTokens?: LooseOptional<number>
              cacheWriteInputTokens?: LooseOptional<number>
            }) => {
              runtimeEvents.push(event)
            },
          },
        }
      ),
    (error) => error instanceof AppError && error.code === 'MODEL_EMPTY_RESPONSE'
  )

  assert.equal(runtimeEvents[0]?.kind, 'usage-telemetry')
  assert.equal(runtimeEvents[0]?.cachedInputTokens, 40)
  assert.equal(runtimeEvents[0]?.cacheReadInputTokens, 40)
  assert.equal(runtimeEvents[0]?.cacheWriteInputTokens, 12)
})

test('TurnRunner treats high-pressure empty streams as recoverable context overflow', async () => {
  const inspector = createInspector()
  const requestFingerprint = {
    id: 'fingerprint-2',
    contextRefCount: 3,
  }

  await assert.rejects(
    () =>
      inspector.consumeAssistantStream(
        createHighPressureMetadataOnlyStream(),
        {
          turn: 1,
          hasToolUse: false,
          accumulatedText: '',
          hasVisibleOutput: false,
        },
        {
          abortSignal: new AbortController().signal,
          model: 'test-model',
          contextPressure: {
            percent: 88,
            usableContextWindow: 200_000,
          },
          requestFingerprint,
          executor: {},
          events: {
            emitTextDelta: () => undefined,
          },
        }
      ),
    (error) =>
      error instanceof AppError &&
      error.code === 'context_length_exceeded' &&
      error.context?.requestFingerprint === requestFingerprint
  )
})

test('TurnRunner uses the shared high-pressure empty stream recovery predicate', () => {
  assert.equal(
    shouldRecoverEmptyStreamAsContextPressure(
      {
        totalChunks: 2,
        partTypes: { start: 1, finish: 1 },
        textDeltaChars: 0,
        reasoningDeltaChars: 0,
        rawVisibleChars: 0,
        rawReasoningChars: 0,
        toolCallCount: 0,
        finishReasons: ['stop'],
        rawFinishReasons: ['stop'],
        inputTokens: 180_000,
        outputTokens: 2,
        visibleOutputTokens: 2,
        totalTokens: 180_002,
        reasoningTokens: null,
        cachedInputTokens: null,
        costUsd: null,
        rawSamples: [],
      },
      {
        percent: 40,
        usableContextWindow: 200_000,
      }
    ),
    true
  )
  assert.equal(
    shouldRecoverEmptyStreamAsContextPressure(
      {
        totalChunks: 2,
        partTypes: { start: 1, finish: 1 },
        textDeltaChars: 0,
        reasoningDeltaChars: 0,
        rawVisibleChars: 0,
        rawReasoningChars: 0,
        toolCallCount: 0,
        finishReasons: ['length'],
        rawFinishReasons: ['length'],
        inputTokens: null,
        outputTokens: 32,
        visibleOutputTokens: 0,
        totalTokens: null,
        reasoningTokens: 32,
        cachedInputTokens: null,
        costUsd: null,
        rawSamples: [],
      },
      {
        percent: 88,
        usableContextWindow: 200_000,
      }
    ),
    false
  )
})

test('TurnRunner keeps display-only reasoning out of model history', () => {
  const inspector = createInspector()
  const history: unknown[] = []

  inspector.appendAssistantMessage(history, [
    { type: 'reasoning', text: '内部思考' },
    { type: 'text', text: '最终回答' },
  ])

  assert.deepEqual(history, [
    {
      role: 'assistant',
      content: [{ type: 'text', text: '最终回答' }],
    },
  ])
})

test('TurnRunner summarizes large tool-call values in replay history', () => {
  const inspector = createInspector()
  const history: unknown[] = []
  const content = '<html><body>generated</body></html>\n'.repeat(1_000)

  inspector.appendAssistantMessage(history, [
    {
      type: 'tool-call',
      toolCallId: 'tool-1',
      toolName: 'produce_artifact',
      input: {
        filename: 'report.html',
        content,
      },
    },
  ])

  const assistantMessage = history[0] as {
    role: 'assistant'
    content: Array<{ type: string; input?: Record<string, unknown> }>
  }
  const toolCall = assistantMessage.content[0]

  assert.equal(toolCall.input?.filename, 'report.html')
  assert.notEqual(toolCall.input?.content, content)
  assert.match(String(toolCall.input?.content), /omitted \d+ chars from "content"/)
})

test('TurnRunner serializes current tool results with the original tool-call output budget', async () => {
  const inspector = createInspector()
  const history: unknown[] = []
  const stdout = 'x'.repeat(20_000)

  await inspector.appendToolResultsToHistory(history, {
    collectAll: async () => [
      {
        toolCallId: 'tool-command',
        toolName: 'run_command',
        args: { command: 'generate-output', maxOutputChars: 20_000 },
        result: { stdout, stderr: '', exitCode: 0 },
      },
    ],
    getTerminalError: () => null,
  })

  const toolMessage = history[0] as {
    content: Array<{ output?: { value?: string } }>
  }
  const serialized = toolMessage.content[0]?.output?.value ?? ''

  assert.ok(serialized.length > 20_000)
  assert.match(serialized, /"stdout":"x+/u)
})

test('TurnRunner only embeds the latest browser screenshot image in a tool result batch', async () => {
  const inspector = createInspector()
  const history: unknown[] = []

  await inspector.appendToolResultsToHistory(history, {
    collectAll: async () => [
      {
        toolCallId: 'tool-old-shot',
        toolName: 'browser_scroll_page',
        result: {
          ok: true,
          automaticScreenshot: {
            ok: true,
            path: '/tmp/old.png',
            relativePath: 'artifacts/screenshots/auto/old.png',
          },
        },
        modelImage: {
          data: 'old-image',
          mediaType: 'image/jpeg',
        },
      },
      {
        toolCallId: 'tool-new-shot',
        toolName: 'browser_click_coordinates',
        result: {
          ok: true,
          automaticScreenshot: {
            ok: true,
            path: '/tmp/new.png',
            relativePath: 'artifacts/screenshots/auto/new.png',
          },
        },
        modelImage: {
          data: 'new-image',
          mediaType: 'image/jpeg',
        },
      },
    ],
    getTerminalError: () => null,
  })

  const toolMessage = history[0] as {
    content: Array<{ output?: { type?: string; value?: unknown } }>
  }
  const oldOutput = toolMessage.content[0]?.output
  const newOutput = toolMessage.content[1]?.output

  assert.equal(oldOutput?.type, 'text')
  assert.match(String(oldOutput?.value), /artifacts\/screenshots\/auto\/old\.png/)
  assert.equal(newOutput?.type, 'content')
  assert.deepEqual((newOutput?.value as any[])[1], {
    type: 'image-data',
    data: 'new-image',
    mediaType: 'image/jpeg',
  })
})

test('TurnRunner keeps only the latest browser screenshot image before provider replay', () => {
  const inspector = createInspector()
  const history: unknown[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'tool-old-shot',
          toolName: 'browser_scroll_page',
          input: { direction: 'down' },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool-old-shot',
          toolName: 'browser_scroll_page',
          output: {
            type: 'content',
            value: [
              {
                type: 'text',
                text: '{"automaticScreenshot":{"relativePath":"artifacts/screenshots/auto/old.png"}}',
              },
              { type: 'image-data', data: 'old-image', mediaType: 'image/jpeg' },
            ],
          },
        },
      ],
    },
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'tool-new-shot',
          toolName: 'browser_click_coordinates',
          input: { x: 10, y: 20 },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool-new-shot',
          toolName: 'browser_click_coordinates',
          output: {
            type: 'content',
            value: [
              {
                type: 'text',
                text: '{"automaticScreenshot":{"relativePath":"artifacts/screenshots/auto/new.png"}}',
              },
              { type: 'image-data', data: 'new-image', mediaType: 'image/jpeg' },
            ],
          },
        },
      ],
    },
  ]

  const sanitizedHistory = inspector.sanitizeHistoryForProvider(history, 'stream', 1) as Array<{
    content: Array<{ output: { value: Array<{ type: string; text?: string; data?: string }> } }>
  }>
  const oldValue = sanitizedHistory[1].content[0].output.value
  const newValue = sanitizedHistory[3].content[0].output.value

  assert.equal(oldValue[0].text, '{"automaticScreenshot":{"relativePath":"artifacts/screenshots/auto/old.png"}}')
  assert.equal(oldValue[1].type, 'text')
  assert.match(oldValue[1].text ?? '', /automaticScreenshot\.relativePath/)
  assert.equal(newValue[1].type, 'image-data')
  assert.equal(newValue[1].data, 'new-image')
})

test('TurnRunner summarizes large legacy tool-call values before provider replay', () => {
  const inspector = createInspector()
  const content = '# Generated\n\n'.repeat(2_000)
  const history: unknown[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'tool-1',
          toolName: 'ws_apply_edit',
          input: {
            path: '/tmp/generated.md',
            content,
          },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool-1',
          toolName: 'ws_apply_edit',
          output: {
            type: 'text',
            value: '{"path":"/tmp/generated.md"}',
          },
        },
      ],
    },
  ]

  const sanitizedHistory = inspector.sanitizeHistoryForProvider(history, 'stream', 1)
  const assistantMessage = sanitizedHistory[0] as {
    content: Array<{ input?: Record<string, unknown> }>
  }
  const toolCall = assistantMessage.content[0]

  assert.strictEqual(sanitizedHistory, history)
  assert.equal(toolCall.input?.path, '/tmp/generated.md')
  assert.notEqual(toolCall.input?.content, content)
  assert.match(String(toolCall.input?.content), /omitted \d+ chars from "content"/)
})

test('TurnRunner self-heals a dangling tool-call before model requests instead of bricking', () => {
  // 流中止会留下没有 tool-result 的悬空 tool-call。发送前的结构自愈应回填/移除该组，
  // 让会话继续，而不是每次 send 都抛校验失败、永久锁死。
  const inspector = createInspector()
  const history: unknown[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'tool-missing',
          toolName: 'run_command',
          input: { cmd: 'pwd' },
        },
      ],
    },
    {
      role: 'user',
      content: '继续',
    },
  ]

  const sanitized = inspector.sanitizeHistoryForProvider(history, 'stream', 1)
  // 自愈后历史满足 provider 校验（悬空 tool-call 已被回填或移除）。
  assert.equal(validateModelHistoryForProvider(sanitized).valid, true)
})

test('TurnRunner fingerprints RetryError lastError and errors details', () => {
  const inspector = createInspector()
  const retryError = Object.assign(new Error('Failed after 3 attempts'), {
    name: 'AI_RetryError',
    lastError: new Error(
      'Client network socket disconnected before secure TLS connection was established'
    ),
    errors: [new Error('Connect Timeout Error')],
  })
  const fingerprint = inspector.buildErrorFingerprint(AppError.from(retryError)).toLowerCase()

  assert.match(fingerprint, /secure tls connection/)
  assert.match(fingerprint, /connect timeout error/)
})

test('TurnRunner retries provider rate-limit statuses without retrying quota errors', () => {
  const inspector = createInspector()
  const retryableRateLimitStatus = Object.assign(new Error('Too many requests'), {
    name: 'AI_APICallError',
    isRetryable: true,
    statusCode: 429,
    responseHeaders: {
      'retry-after': '2',
    },
  })
  const retryableRateLimitCode = Object.assign(new Error('Rate limit exceeded'), {
    name: 'AI_APICallError',
    code: 'rate_limit_error',
  })
  const quotaError = Object.assign(new Error('You exceeded your current quota.'), {
    name: 'AI_APICallError',
    code: 'insufficient_quota',
  })

  assert.equal(
    inspector.shouldRetryConnectionError(retryableRateLimitStatus, 1, {
      abortSignal: new AbortController().signal,
    }),
    true
  )
  assert.equal(inspector.isTransientConnectionError(AppError.from(retryableRateLimitStatus)), true)
  assert.equal(inspector.isTransientConnectionError(AppError.from(retryableRateLimitCode)), true)
  assert.equal(inspector.getRetryDelayMs(1, retryableRateLimitStatus), 2_000)
  assert.equal(inspector.isTransientConnectionError(AppError.from(quotaError)), false)
})

test('TurnRunner does not retry authorization failures wrapped as connection errors', () => {
  const inspector = createInspector()
  const authError = Object.assign(new Error('Cannot connect to API: 401 Unauthorized'), {
    name: 'AI_APICallError',
  })
  const retryError = Object.assign(
    new Error('Failed after 3 attempts. Last error: Cannot connect to API: 401 Unauthorized'),
    {
      name: 'AI_RetryError',
      lastError: authError,
      errors: [authError],
    }
  )

  assert.equal(
    inspector.shouldRetryConnectionError(retryError, 1, {
      abortSignal: new AbortController().signal,
    }),
    false
  )
  assert.equal(inspector.isTransientConnectionError(AppError.from(retryError)), false)
})

test('TurnRunner does not retry quota errors mixed with prior connection failures', () => {
  const inspector = createInspector()
  const networkError = Object.assign(new Error('Cannot connect to API: other side closed'), {
    name: 'AI_APICallError',
    cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }),
  })
  const quotaError = {
    type: 'error',
    sequence_number: 2,
    error: {
      type: 'insufficient_quota',
      code: 'insufficient_quota',
      message:
        'You exceeded your current quota, please check your plan and billing details. For more information on this error, read the docs: https://platform.openai.com/docs/guides/error-codes/api-errors.',
      param: null,
    },
  }
  const retryError = Object.assign(
    new Error('Failed after 2 attempts. Last error: insufficient_quota'),
    {
      name: 'AI_RetryError',
      lastError: quotaError,
      errors: [networkError, quotaError],
    }
  )

  assert.equal(
    inspector.shouldRetryConnectionError(retryError, 1, {
      abortSignal: new AbortController().signal,
    }),
    false
  )
  assert.equal(inspector.isTransientConnectionError(AppError.from(retryError)), false)
})

test('TurnRunner uses exponential backoff with jitter for connection retries (cap at 30s, 5 attempts)', () => {
  const inspector = createInspector()
  const networkError = Object.assign(new Error('Cannot connect to API: Connect Timeout Error'), {
    name: 'AI_APICallError',
    cause: Object.assign(new Error('Connect Timeout Error'), { code: 'ETIMEDOUT' }),
    statusCode: undefined,
  })

  // base × 2^(attempt-1)，封顶 30s，外加 ±750ms jitter；
  // 用范围断言而不是定值，避免 jitter 让用例 1/1500 概率假阳。
  const expectRange = (attempt: number, expectedBase: number) => {
    const samples = Array.from({ length: 16 }, () => inspector.getRetryDelayMs(attempt))
    for (const sample of samples) {
      assert.ok(
        sample >= expectedBase - 750 && sample <= expectedBase + 750,
        `attempt ${attempt} delay ${sample} should be within ±750ms of base ${expectedBase}`
      )
    }
  }

  expectRange(1, 3_000)
  expectRange(2, 6_000)
  expectRange(3, 12_000)
  expectRange(4, 24_000)
  // 第 5 次理论值 48s 被 cap 到 30s。
  expectRange(5, 30_000)

  assert.equal(
    inspector.shouldRetryConnectionError(networkError, 5, {
      abortSignal: new AbortController().signal,
    }),
    true
  )
  assert.equal(
    inspector.shouldRetryConnectionError(networkError, 6, {
      abortSignal: new AbortController().signal,
    }),
    false
  )
})

test('TurnRunner honors provider retry-after headers for retry delay', () => {
  const inspector = createInspector()
  const retryAfterMsError = Object.assign(new Error('Service unavailable'), {
    name: 'AI_APICallError',
    statusCode: 503,
    responseHeaders: {
      'retry-after-ms': '1250',
    },
  })
  const retryAfterSecondsError = Object.assign(new Error('Service unavailable'), {
    name: 'AI_APICallError',
    statusCode: 503,
    data: {
      responseHeaders: {
        'retry-after': '2',
      },
    },
  })

  assert.equal(inspector.getRetryDelayMs(1, retryAfterMsError), 1_250)
  assert.equal(inspector.getRetryDelayMs(1, retryAfterSecondsError), 2_000)
  assert.equal(
    inspector.shouldRetryConnectionError(retryAfterMsError, 1, {
      abortSignal: new AbortController().signal,
    }),
    true
  )
})

test('TurnRunner retries pure connection failures without API status', () => {
  const inspector = createInspector()
  const networkError = Object.assign(new Error('Cannot connect to API: Connect Timeout Error'), {
    name: 'AI_APICallError',
    cause: Object.assign(new Error('Connect Timeout Error'), { code: 'ETIMEDOUT' }),
    statusCode: undefined,
  })

  assert.equal(
    inspector.shouldRetryConnectionError(networkError, 1, {
      abortSignal: new AbortController().signal,
    }),
    true
  )
})
