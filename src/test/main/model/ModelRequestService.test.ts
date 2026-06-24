/**
 * @test-meta
 * title: 模型请求统一层
 * summary: 模型运行时 · 请求：验证后端模型请求通过接口式 service 调度，再由 transport 适配 AI SDK。
 * area: model-runtime
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'
import { z } from 'zod'

import { AiSdkModelRequestTransport, ModelRequestService } from '@velaros/model-runtime'

test('ModelRequestService createChatQaMemoryDraft dispatches a scoped endpoint request through transport', async () => {
  const envelopes: unknown[] = []
  const service = new ModelRequestService({
    transport: {
      generateText: async (envelope: unknown) => {
        envelopes.push(envelope)
        return {
          output: {
            title: '统一请求层',
          },
        } as any
      },
      streamText: (() => {
        throw new Error('streamText should not be called')
      }) as any,
      createObjectOutput: (input: unknown) => ({ kind: 'object-output', input }) as any,
    },
  })

  const output = await service.createChatQaMemoryDraft<{ title: string }>({
    model: 'fake-model' as any,
    prompt: 'hello',
    schema: z.object({ title: z.string() }),
    schemaName: 'test_schema',
    schemaDescription: 'test schema',
    maxRetries: 0,
  })

  assert.deepEqual(output, { title: '统一请求层' })
  assert.equal(envelopes.length, 1)
  assert.equal((envelopes[0] as any).endpoint, 'memory.chat-qa-draft')
  assert.equal((envelopes[0] as any).request.maxRetries, 0)
  assert.ok((envelopes[0] as any).request.output)
  assert.match((envelopes[0] as any).request.system, /记忆整理助手/)
  assert.equal((envelopes[0] as any).request.messages[0].content, 'hello')
})

test('ModelRequestService translateThinkingText collects streamed text and supports early stop', async () => {
  const service = new ModelRequestService({
    transport: {
      generateText: async () => {
        throw new Error('generateText should not be called')
      },
      streamText: ((envelope: unknown) => {
        assert.equal((envelope as any).endpoint, 'chat.thinking-translation')
        assert.match((envelope as any).request.system, /Translate the input into 简体中文/)
        return {
          textStream: (async function* () {
            yield 'feat'
            yield ': '
            yield 'centralize requests'
            yield ' extra'
          })(),
        }
      }) as any,
      createObjectOutput: (() => {
        throw new Error('createObjectOutput should not be called')
      }) as any,
    },
  })

  const output = await service.translateThinkingText({
    model: 'fake-model' as any,
    sourceText: 'hello',
    targetLanguage: '简体中文',
    maxRetries: 0,
    stopWhen: (text) => text.length > 24,
  })

  assert.equal(output, 'feat: centralize requests')
})

test('AiSdkModelRequestTransport adapts generateText to the AI SDK transport function', async () => {
  const calls: unknown[] = []
  const transport = new AiSdkModelRequestTransport({
    generateText: async (request: unknown) => {
      calls.push(request)
      return {
        output: {
          ok: true,
        },
      } as any
    },
  })

  const output = await transport.generateText({
    endpoint: 'test.transport',
    request: {
      model: 'fake-model' as any,
      messages: [{ role: 'user', content: 'hello' }],
      maxRetries: 0,
    },
  })

  assert.deepEqual((output as any).output, { ok: true })
  assert.equal(calls.length, 1)
  assert.equal((calls[0] as any).maxRetries, 0)
})
