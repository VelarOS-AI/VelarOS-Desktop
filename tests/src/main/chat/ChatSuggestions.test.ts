import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { IpcChannel, type Person } from '@velaros/ipc'

import { createModelRequestClient } from '@velaros-ai/velaros/model'
import { type ModelRequestClientApi, type ModelRequestObjectInput } from '@velaros-ai/velaros/model'

import { AssistanceService } from '../../../../src/main/application/services/AssistanceService'
import type {
  ChatSuggestionDraftSet,
  SuggestionMemoryContext,
} from '../../../../src/main/domain/rules/AssistanceRules'
import {
  AssistanceIpcRequestArgSchemas,
  ChatSuggestionDraftSetSchema,
} from '../../../../src/main/domain/rules/AssistanceRules'
import { ConversationFixturePerson } from '../../../fixtures/conversationPerson'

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

  public constructor(private readonly response: ChatSuggestionDraftSet = { suggestions: [] }) {
    this.client.generateObject = (request) => this.generateObject(request)
  }
  public readonly requests: RecordedSuggestionRequest[] = []

  public async generateObject<TOutput = unknown>(
    request: ModelRequestObjectInput<TOutput>
  ): Promise<TOutput> {
    this.requests.push(request)
    return this.response as TOutput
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
  configured = true,
  person?: Person,
  nextSuggestions?: () => Promise<ChatSuggestionDraftSet['suggestions']>,
  suggestionsEnabled = true
): AssistanceService {
  // 夹具仅实现本场景的配置和模型解析入口；模型请求经真实产品 owner 拼装。
  const config: any = {
    chatConfig: { provider: 'openai', model: 'fixture-model' },
    systemConfig: {
      auxiliaryModel: {
        enabled: true,
        nextSuggestions: suggestionsEnabled,
        provider: configured ? 'openai' : '',
        model: configured ? 'fixture-model' : '',
      },
    },
  }
  const modelResolver: any = {
    resolve: async () => ({
      provider: () => 'fixture-model',
      model: 'fixture-model',
      modelRequestOptions: { requestPolicy: { temperature: 0.3 } },
    }),
  }
  return new AssistanceService({
    people: {
      get: async (id) => {
        assert.ok(person, 'base suggestions must not read a person')
        assert.equal(id, person.id)
        return person
      },
    },
    config,
    selectModel: (chat, _system, selection) => ({
      ...chat,
      provider: selection.provider ?? chat.provider,
      model: selection.model ?? chat.model,
    }),
    assertAccess: () => {},
    modelResolver,
    requests: requestClient,
    nextSuggestions,
    readSuggestionMemories: () => memories,
  })
}

void describe('chat suggestion request ownership', () => {
  void test('turning off next steps skips both the brief read and request', async () => {
    const client = new SuggestionRequestRecorder({ suggestions: [] })
    const owner = createSuggestionOwner(
      client.client,
      memoryContext(0),
      true,
      undefined,
      async () => assert.fail('unexpected read'),
      false
    )
    const result = await owner.generateSuggestions({
      sessionId: 'session',
      locale: 'en-US',
      phase: 'next-turn',
      inputId: 'completed',
    })
    assert.deepEqual(result.suggestions, [])
    assert.equal(client.requests.length, 0)
    await owner.close()
  })
  void test('starter generation and brief reading keep ranked, trimmed, distinct suggestions', async () => {
    const response = ChatSuggestionDraftSetSchema.parse({
      suggestions: [
        { title: ' ', prompt: 'empty title', reason: 'reason', confidence: 1 },
        { title: ' First ', prompt: ' Run tests ', reason: ' Check the change ', confidence: 0.9 },
        { title: 'Duplicate', prompt: 'run TESTS', reason: 'same intent', confidence: 0.8 },
        ...Array.from({ length: 5 }, (_, index) => ({
          title: `Action ${index}`,
          prompt: ` Next ${index} `,
          reason: ' Useful follow-up ',
          confidence: 0.7 - index * 0.1,
        })),
      ],
    })
    for (const [phase, limit] of [
      ['new-session', 4],
      ['next-turn', 3],
    ] as const) {
      const client = new SuggestionRequestRecorder(response)
      const owner = createSuggestionOwner(
        client.client,
        memoryContext(5),
        true,
        undefined,
        async () => response.suggestions
      )
      const result = await owner.generateSuggestions({
        sessionId: 'session',
        locale: 'en-US',
        ...(phase === 'new-session'
          ? { phase, personId: null }
          : { phase, inputId: 'completed-turn' }),
      })
      assert.deepEqual(
        result.suggestions.map((entry) => entry.prompt),
        ['Run tests', 'Next 0', 'Next 1', 'Next 2'].slice(0, limit)
      )
      assert.equal(result.suggestions[0]?.title, 'First')
      assert.equal(result.suggestions[0]?.reason, 'Check the change')
      assert.equal(result.suggestions[0]?.confidence, 0.9)
      if (phase === 'next-turn') {
        assert.equal(client.requests.length, 0)
        await owner.close()
        continue
      }
      assert.ok(client.requests[0]!.system.includes(`Return up to ${limit} suggestions`))
      assert.ok(client.requests[0]!.system.includes('Return an empty list'))
      await owner.close()
    }
  })

  for (const locale of ['zh-CN', 'en-US'] as const) {
    for (const phase of ['new-session', 'next-turn'] as const) {
      void test(
        phase === 'next-turn'
          ? `${locale} reads the brief without a model request`
          : `${locale} starter uses memories and output schema`,
        async () => {
          const client = new SuggestionRequestRecorder()
          const owner = createSuggestionOwner(client.client, memoryContext(5))
          assert.deepEqual(
            await owner.generateSuggestions({
              sessionId: 'fixture-session',
              locale,
              ...(phase === 'new-session'
                ? { phase, personId: null }
                : { phase, inputId: 'fixture-input' }),
            }),
            { suggestions: [], memoryCount: phase === 'next-turn' ? 0 : 5 }
          )
          if (phase === 'next-turn') {
            assert.equal(client.requests.length, 0)
            await owner.close()
            return
          }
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
              'Without a selected person, only use intentions supported by multiple memories.'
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
          assert.equal(String(content).includes('fixture-input'), false)
        }
      )
    }
  }

  void test('insufficient memory skips starters while missing auxiliary configuration uses chat', async () => {
    const client = new SuggestionRequestRecorder()
    const payload = {
      sessionId: 'fixture-session',
      personId: null,
      locale: 'en-US' as const,
      phase: 'new-session' as const,
    }
    assert.deepEqual(
      await createSuggestionOwner(client.client, memoryContext(4)).generateSuggestions(payload),
      { suggestions: [], memoryCount: 4 }
    )
    assert.equal(client.requests.length, 0)
    await createSuggestionOwner(client.client, memoryContext(5), false).generateSuggestions(payload)
    assert.equal(client.requests.length, 1)
  })

  void test('a selected instantiated person supplies starter expertise before any conversation exists', async () => {
    const client = new SuggestionRequestRecorder()
    const person = {
      ...ConversationFixturePerson,
      configuration: {
        ...ConversationFixturePerson.configuration,
        instructions: 'PERSON_STARTER_EXPERTISE',
      },
    }
    const owner = createSuggestionOwner(client.client, memoryContext(0), true, person)
    await owner.generateSuggestions({
      sessionId: 'never-sent',
      personId: person.id,
      locale: 'zh-CN',
      phase: 'new-session',
    })
    assert.equal(client.requests.length, 1)
    assert.ok(String(client.requests[0]?.messages[0]?.content).includes('PERSON_STARTER_EXPERTISE'))
    assert.ok(String(client.requests[0]?.messages[0]?.content).includes(person.name))
    await owner.close()
  })
})

void test('next-turn IPC accepts only a scoped input, never history or model selection', () => {
  const schema = AssistanceIpcRequestArgSchemas[IpcChannel.Chat_GenerateSuggestions]
  const scope = { sessionId: 'session', locale: 'zh-CN', phase: 'next-turn' }
  const request = { ...scope, inputId: 'message' }
  assert.ok(schema.safeParse([request]).success)
  for (const invalid of [
    scope,
    { ...request, transcript: 'old transcript' },
    { ...request, provider: 'openai' },
    { ...request, model: 'obsolete' },
  ]) {
    assert.equal(schema.safeParse([invalid]).success, false)
  }
})
