
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { LanguageModelV3 } from '@ai-sdk/provider'
import {
  AgentTurnHistoryHelper,
  ContextAttentionSessionRegistry,
  StreamTurn,
  type StreamTurnToolContext,
  type StreamTurnToolRegistry,
} from '@velaros-ai/agent-runtime'
import type { AgentConnectionRetryHelper } from '@velaros-ai/agent-runtime'

void describe('StreamTurn provider request cancellation', () => {
  void test('aborts the provider attempt when an idle stream times out', async () => {
    const parentAbortController = new AbortController()
    let providerAbortSignal: AbortSignal | undefined
    const model = {
      specificationVersion: 'v3',
      provider: 'test-provider',
      modelId: 'test-model',
      supportedUrls: {},
      async doGenerate() {
        throw new Error('not used')
      },
      async doStream(options) {
        providerAbortSignal = options.abortSignal
        return {
          stream: new ReadableStream({
            start(controller) {
              controller.enqueue({ type: 'stream-start', warnings: [] })
            },
          }),
        }
      },
    } satisfies LanguageModelV3
    const toolRegistry = {
      get() {
        return undefined
      },
      listAvailable() {
        return []
      },
      getDescriptor() {
        return undefined
      },
      toAiTools() {
        return {}
      },
    } as StreamTurnToolRegistry<StreamTurnToolContext>
    const retryOnce = {
      async runWithConnectionRetry<T>(operation: () => Promise<T>): Promise<T> {
        return operation()
      },
    } as unknown as AgentConnectionRetryHelper
    const streamTurn = new StreamTurn(
      toolRegistry,
      retryOnce,
      new AgentTurnHistoryHelper(),
      new ContextAttentionSessionRegistry()
    )

    await assert.rejects(
      streamTurn.executeStreamTurn({
        provider: () => model,
        model: model.modelId,
        systemPrompt: 'System prompt',
        history: [{ role: 'user', content: 'Keep waiting.' }],
        toolContext: {
          abortSignal: parentAbortController.signal,
          sessionId: 'stream-timeout-session',
          codingSession: {
            getWorkspaceRevisionHints: () => ({}),
            getWorkspaceExternallyTouchedPaths: () => [],
          },
        },
        executor: {
          enqueue() {},
        },
        events: {
          emitRuntime() {},
          emitAssistantRaw() {},
          emitReasoningDelta() {},
          emitTextDelta() {},
          emitGeneratedFile() {},
          emitSource() {},
          emitToolStart() {},
        },
        abortSignal: parentAbortController.signal,
        idleStallTimeoutMs: 10,
        turn: 1,
      }),
      /10ms/u
    )

    assert.equal(parentAbortController.signal.aborted, false)
    assert.equal(providerAbortSignal?.aborted, true)
  })

  void test('treats raw provider heartbeats as stream activity without rendering them', async () => {
    const parentAbortController = new AbortController()
    let providerAbortSignal: AbortSignal | undefined
    const model = {
      specificationVersion: 'v3',
      provider: 'test-provider',
      modelId: 'test-model',
      supportedUrls: {},
      async doGenerate() {
        throw new Error('not used')
      },
      async doStream(options) {
        providerAbortSignal = options.abortSignal
        let heartbeat: ReturnType<typeof setInterval> | undefined
        let finish: ReturnType<typeof setTimeout> | undefined
        return {
          stream: new ReadableStream({
            start(controller) {
              controller.enqueue({ type: 'stream-start', warnings: [] })
              heartbeat = setInterval(() => {
                controller.enqueue({
                  type: 'raw',
                  rawValue: { type: 'provider.keepalive', waiting: true },
                })
              }, 5)
              finish = setTimeout(() => {
                if (heartbeat) clearInterval(heartbeat)
                controller.enqueue({ type: 'text-start', id: 'text-1' })
                controller.enqueue({ type: 'text-delta', id: 'text-1', delta: 'HEARTBEAT_OK' })
                controller.enqueue({ type: 'text-end', id: 'text-1' })
                controller.enqueue({
                  type: 'finish',
                  finishReason: { unified: 'stop', raw: 'stop' },
                  usage: {
                    inputTokens: {
                      total: undefined,
                      noCache: undefined,
                      cacheRead: undefined,
                      cacheWrite: undefined,
                    },
                    outputTokens: {
                      total: undefined,
                      text: undefined,
                      reasoning: undefined,
                    },
                  },
                })
                controller.close()
              }, 35)
            },
            cancel() {
              if (heartbeat) clearInterval(heartbeat)
              if (finish) clearTimeout(finish)
            },
          }),
        }
      },
    } satisfies LanguageModelV3
    const toolRegistry = {
      get() {
        return undefined
      },
      listAvailable() {
        return []
      },
      getDescriptor() {
        return undefined
      },
      toAiTools() {
        return {}
      },
    } as StreamTurnToolRegistry<StreamTurnToolContext>
    const retryOnce = {
      async runWithConnectionRetry<T>(operation: () => Promise<T>): Promise<T> {
        return operation()
      },
    } as unknown as AgentConnectionRetryHelper
    const streamTurn = new StreamTurn(
      toolRegistry,
      retryOnce,
      new AgentTurnHistoryHelper(),
      new ContextAttentionSessionRegistry()
    )
    const history = [{ role: 'user' as const, content: 'Keep waiting.' }]
    let visibleText = ''

    await streamTurn.executeStreamTurn({
      provider: () => model,
      model: model.modelId,
      systemPrompt: 'System prompt',
      history,
      toolContext: {
        abortSignal: parentAbortController.signal,
        sessionId: 'stream-heartbeat-session',
        codingSession: {
          getWorkspaceRevisionHints: () => ({}),
          getWorkspaceExternallyTouchedPaths: () => [],
        },
      },
      executor: {
        enqueue() {},
      },
      events: {
        emitRuntime() {},
        emitAssistantRaw() {},
        emitReasoningDelta() {},
        emitTextDelta(text) {
          visibleText += text
        },
        emitGeneratedFile() {},
        emitSource() {},
        emitToolStart() {},
      },
      abortSignal: parentAbortController.signal,
      idleStallTimeoutMs: 12,
      turn: 1,
    })

    assert.equal(visibleText, 'HEARTBEAT_OK')
    assert.equal(parentAbortController.signal.aborted, false)
    assert.equal(providerAbortSignal?.aborted, false)
    assert.equal(history.length, 2)
  })
})
