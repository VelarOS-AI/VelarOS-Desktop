/**
 * @test-meta
 * title: PureChatExecutionService
 * summary: 纯净聊天执行不注册工具、使用极简 system prompt
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'
import type { ModelMessage } from 'ai'

import { PureChatExecutionService } from '../../../main/chat/PureChatExecutionService'
import { buildPureChatSystemPrompt } from '../../../main/chat/pureChatSystemPrompt'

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
  const service = new PureChatExecutionService(
    {
      runManagedExecution: async ({ run }) => {
        await run({
          abortController: new AbortController(),
          events: {
            emitRuntime: () => undefined,
            emitTextDelta: () => undefined,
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
        openPureChatStream: (input: { system: string }) => {
          capturedSystem = input.system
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
})
