/**
 * @test-meta
 * title: PureChatExecutionService
 * summary: 纯净聊天执行不注册工具、使用极简 system prompt
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import type { ChatRuntimeEvent, StreamTurnContextPayload } from '@velaros/core/types'

import { PureChatExecutionService } from '../../../main/chat/PureChatExecutionService'
import { buildPureChatSystemPrompt } from '../../../main/chat/pureChatSystemPrompt'

type PureChatRunManagedExecutionInput = {
  run: (controller: {
    abortController: AbortController
    events: {
      emitRuntime: (event: ChatRuntimeEvent) => void
      emitTextDelta: (text: string) => void
      emitTurnContext: (payload: StreamTurnContextPayload) => void
    }
  }) => Promise<void>
}

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  }),
})

test('buildPureChatSystemPrompt mentions no tools', () => {
  const prompt = buildPureChatSystemPrompt('zh-CN')
  assert.match(prompt, /你没有工具/)
  assert.match(prompt, /纯净聊天/)
})

test('PureChatExecutionService uses openPureChatStream without tools', async () => {
  let capturedSystem = ''
  let capturedRequest: { maxOutputTokens?: number; temperature?: number; topP?: number } | null = null
  let capturedWorkspaceContextId: unknown = undefined
  const captured: {
    turnContext: Nullable<Pick<StreamTurnContextPayload, 'systemPrompt'>>
  } = {
    turnContext: null,
  }
  const runtimeEvents: ChatRuntimeEvent[] = []
  const service = new PureChatExecutionService(
    {
      runManagedExecution: async (
        input: PureChatRunManagedExecutionInput & { sourceWorkspaceContextId?: unknown }
      ) => {
        capturedWorkspaceContextId = input.sourceWorkspaceContextId
        const { run } = input
        await run({
          abortController: new AbortController(),
          events: {
            emitRuntime: (event: ChatRuntimeEvent) => runtimeEvents.push(event),
            emitTextDelta: () => undefined,
            emitTurnContext: (payload: StreamTurnContextPayload) => {
              captured.turnContext = payload
            },
          },
        } as any)
        return {} as any
      },
    } as any,
    {
      get chatConfig() {
        return {
          provider: 'openrouter',
          model: 'deepseek/deepseek-v3.2',
          apiKey: 'key',
          baseURL: 'https://example.test/v1',
          systemPromptAppend: '',
        }
      },
      get systemConfig() {
        return { thinkingDepth: 'balanced', contextSummarizer: null }
      },
    } as any,
    {
      modelRequestService: {
        openPureChatStream: (input: {
          system: string
          maxOutputTokens?: number
          temperature?: number
          topP?: number
        }) => {
          capturedSystem = input.system
          capturedRequest = {
            maxOutputTokens: input.maxOutputTokens,
            temperature: input.temperature,
            topP: input.topP,
          }
          return {
            textStream: (async function* () {
              yield 'ok'
            })(),
          }
        },
      } as any,
      modelResolver: {
        resolve: async () => ({
          model: 'test-model',
          provider: (model: string) => model,
          modelRequestOptions: {},
        }),
      } as any,
    }
  )

  const messages: ModelMessage[] = [{ role: 'user', content: 'hi' }]

  await service.run({
    sourceSessionId: 'session-1',
    sourceWorkspaceContextId: 'ctx-pure',
    messages,
    config: {
      provider: 'openrouter',
      model: 'deepseek/deepseek-v3.2',
      apiKey: 'key',
      baseURL: 'https://example.test/v1',
      locale: 'zh-CN',
      sessionId: 'session-1',
      windowId: 1,
    },
    events: {
      emitRuntime: () => undefined,
      emitTextDelta: () => undefined,
    } as any,
  })

  assert.match(capturedSystem, /你没有工具/)
  assert.deepEqual(capturedRequest, {
    maxOutputTokens: 4096,
    temperature: 0.1,
    topP: 0.8,
  })
  const turnContext = captured.turnContext
  assert.ok(turnContext)
  assert.equal(turnContext.systemPrompt, capturedSystem)
  assert.equal(capturedWorkspaceContextId, 'ctx-pure')
  assert.deepEqual(
    runtimeEvents
      .filter((event) => event.kind === 'phase')
      .map((event) => event.teamPhase),
    ['building-prompt', 'requesting-model']
  )
})

test('PureChatExecutionService times out stalled model streams', async () => {
  let observedAbortSignal: AbortSignal | undefined
  const runtimeEvents: ChatRuntimeEvent[] = []
  const service = new PureChatExecutionService(
    {
      runManagedExecution: async ({ run }: PureChatRunManagedExecutionInput) => {
        await run({
          abortController: new AbortController(),
          events: {
            emitRuntime: (event: ChatRuntimeEvent) => runtimeEvents.push(event),
            emitTextDelta: () => undefined,
            emitTurnContext: () => undefined,
          },
        } as any)
        return {} as any
      },
    } as any,
    {
      get chatConfig() {
        return {
          provider: 'openrouter',
          model: 'deepseek/deepseek-v3.2',
          apiKey: 'key',
          baseURL: 'https://example.test/v1',
          systemPromptAppend: '',
        }
      },
      get systemConfig() {
        return { thinkingDepth: 'balanced', contextSummarizer: null }
      },
    } as any,
    {
      pureChatTimeoutMs: 5,
      modelRequestService: {
        openPureChatStream: (input: { abortSignal?: AbortSignal }) => {
          observedAbortSignal = input.abortSignal
          return {
            textStream: (async function* () {
              yield* []
              await new Promise<void>((_resolve, reject) => {
                input.abortSignal?.addEventListener(
                  'abort',
                  () => reject(input.abortSignal?.reason ?? new Error('aborted')),
                  { once: true }
                )
              })
            })(),
          }
        },
      } as any,
      modelResolver: {
        resolve: async () => ({
          model: 'test-model',
          provider: (model: string) => model,
          modelRequestOptions: {},
        }),
      } as any,
    }
  )

  await assert.rejects(
    () =>
      service.run({
        sourceSessionId: 'session-timeout',
        messages: [{ role: 'user', content: 'hi' }],
        config: {
          provider: 'openrouter',
          model: 'deepseek/deepseek-v3.2',
          apiKey: 'key',
          baseURL: 'https://example.test/v1',
          locale: 'zh-CN',
          sessionId: 'session-timeout',
          windowId: 1,
        },
        events: {
          emitRuntime: () => undefined,
          emitTextDelta: () => undefined,
        } as any,
      }),
    (error) => error instanceof Error && 'code' in error && error.code === 'TIMEOUT'
  )
  assert.equal(observedAbortSignal?.aborted, true)
  const lastRuntimeEvent = runtimeEvents.at(-1)
  assert.equal(lastRuntimeEvent?.kind, 'error')
  assert.equal(lastRuntimeEvent?.kind === 'error' ? lastRuntimeEvent.code : undefined, 'TIMEOUT')
})
