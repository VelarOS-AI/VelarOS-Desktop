import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createModelRequestClient } from '@velaros-ai/velaros/model'
import { type ModelRequestClientApi, type ModelRequestObjectInput } from '@velaros-ai/velaros/model'

import { AssistanceService } from '../../../../src/main/application/services/AssistanceService'
import type { SuggestionMemoryContext } from '../../../../src/main/domain/rules/AssistanceRules'

type RecordedSuggestionRequest = Pick<
  ModelRequestObjectInput,
  | 'endpoint'
  | 'model'
  | 'system'
  | 'messages'
  | 'schemaName'
  | 'maxRetries'
  | 'modelRequestOptions'
  | 'abortSignal'
>

class SuggestionRequestRecorder {
  public readonly client = createModelRequestClient()

  public constructor() {
    this.client.generateObject = (request) => this.generateObject(request)
  }
  public readonly requests: RecordedSuggestionRequest[] = []

  public async generateObject<TOutput = unknown>(
    request: ModelRequestObjectInput<TOutput>
  ): Promise<TOutput> {
    this.requests.push(request)
    return { suggestions: [] } as TOutput
  }
}

function memoryContext(count: number): SuggestionMemoryContext {
  return {
    count,
    content: Array.from({ length: count }, (_, index) => `- claim-${index} summary`).join('\n'),
  }
}

function createSuggestionOwner(
  requestClient: ModelRequestClientApi,
  memories: SuggestionMemoryContext,
  configured = true
): AssistanceService {
  // 夹具仅实现本场景的配置和模型解析入口；模型请求经真实产品 owner 拼装。
  const config: any = {
    chatConfig: { provider: 'openai', model: 'fixture-model', apiKey: '', baseURL: '' },
    systemConfig: {
      auxiliaryModels: {
        chatSuggestions: {
          enabled: true,
          provider: configured ? 'openai' : '',
          model: configured ? 'fixture-model' : '',
        },
      },
    },
    modelProviders: { findRuntimeConfig: () => ({ apiKey: '', baseURL: '' }) },
  }
  const modelResolver: any = {
    resolve: async () => ({
      provider: () => 'fixture-model',
      model: 'fixture-model',
      modelRequestOptions: { requestPolicy: { temperature: 0.3 } },
    }),
  }
  return new AssistanceService({
    config,
    selectModel: (chat, _system, selection) => ({
      ...chat,
      provider: selection.provider ?? chat.provider,
      model: selection.model ?? chat.model,
    }),
    assertAccess: () => {},
    modelResolver,
    requests: requestClient,
    readSuggestionMemories: () => memories,
  })
}

void describe('chat suggestion request ownership', () => {
  for (const locale of ['zh-CN', 'en-US'] as const) {
    for (const phase of ['new-session', 'next-turn'] as const) {
      void test(`${locale} ${phase} carries the scene prompt, memories and output schema`, async () => {
        const client = new SuggestionRequestRecorder()
        const owner = createSuggestionOwner(client.client, memoryContext(5))
        assert.deepEqual(
          await owner.generateSuggestions({
            sessionId: 'fixture-session',
            locale,
            phase,
            workspaceRoot: '/fixture',
            transcript: 'fixture conversation',
          }),
          { suggestions: [], memoryCount: 5 }
        )
        const [request] = client.requests
        assert.ok(request)
        assert.equal(request.endpoint, `chat.suggestions.${phase}`)
        assert.ok(
          request.system.includes(
            `Write in ${locale === 'zh-CN' ? 'Simplified Chinese' : 'English'}.`
          )
        )
        assert.ok(
          request.system.includes(
            phase === 'new-session'
              ? 'Only suggest intentions strongly supported by multiple memories.'
              : 'Do not repeat work that the assistant already completed.'
          )
        )
        assert.equal(request.schemaName, 'ChatSuggestionSet')
        assert.equal(request.maxRetries, 0)
        assert.equal(request.model, 'fixture-model')
        assert.deepEqual(request.modelRequestOptions, { requestPolicy: { temperature: 0.3 } })
        assert.ok(request.abortSignal instanceof AbortSignal)
        const content = request.messages[0]?.content
        assert.equal(typeof content, 'string')
        assert.ok(String(content).includes('claim-0 summary'))
        assert.equal(String(content).includes('fixture conversation'), phase === 'next-turn')
      })
    }
  }

  void test('insufficient memory skips starters while missing auxiliary configuration uses chat', async () => {
    const client = new SuggestionRequestRecorder()
    const payload = {
      sessionId: 'fixture-session',
      locale: 'en-US' as const,
      phase: 'new-session' as const,
      workspaceRoot: '/fixture',
    }
    assert.deepEqual(
      await createSuggestionOwner(client.client, memoryContext(4)).generateSuggestions(payload),
      { suggestions: [], memoryCount: 4 }
    )
    assert.equal(client.requests.length, 0)
    await createSuggestionOwner(client.client, memoryContext(5), false).generateSuggestions(payload)
    assert.equal(client.requests.length, 1)
  })
})
