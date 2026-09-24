import { createModelRequestClient } from '@velaros-ai/model'
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import type { MemoryRecallItem } from '@velaros-ai/memory'
import { ModelRequestClientApi, type ModelRequestObjectInput } from '@velaros-ai/model'
import { AssistanceService } from '../../../../../src/main/platform/application/services/AssistanceService'
import {
  readChatSuggestionMemories,
  resolveChatSuggestionMemoryScope,
  selectEligibleSuggestionMemories,
} from '../../../../../src/mods/memory/main/suggestions'

function memory(scopeId: string, claimId: string): MemoryRecallItem {
  return {
    id: claimId,
    claimId,
    conceptId: `concept:${claimId}`,
    conceptType: 'project',
    predicate: 'fact_about',
    title: claimId,
    summary: `${claimId} summary`,
    value: claimId,
    scopeType: scopeId === 'global' ? 'global' : 'workspace',
    scopeId,
    confidence: 0.9,
    salience: 0.8,
    activation: 0.8,
    updatedAt: 1,
    snapshotVersion: 1,
    retrievalReason: 'scope',
    evidenceIds: [],
    path: [],
  }
}

void describe('chat suggestion memory scope', () => {
  void test('does not fall back from a browser start page to the system memory pool', () => {
    assert.equal(resolveChatSuggestionMemoryScope({ space: WorkspaceSpaceKind.Browser }), null)
    assert.equal(
      resolveChatSuggestionMemoryScope({
        space: WorkspaceSpaceKind.Browser,
        browserSiteUrl: 'not a url',
      }),
      null
    )
  })

  void test('uses the exact browser origin or project root when the entity is known', () => {
    assert.equal(
      resolveChatSuggestionMemoryScope({
        space: WorkspaceSpaceKind.Browser,
        browserSiteUrl: 'https://example.com/tasks/1',
      }),
      'site:https://example.com'
    )
    assert.equal(
      resolveChatSuggestionMemoryScope({
        space: WorkspaceSpaceKind.Project,
        workspaceRoot: '/repo/velaros',
      }),
      'project:/repo/velaros'
    )
  })

  void test('keeps only claims owned by the exact suggestion scope', () => {
    const expectedScope = 'project:/repo/velaros'
    const eligible = selectEligibleSuggestionMemories(
      [
        memory('global', 'global-claim'),
        memory('project:/repo/other', 'other-claim'),
        memory(expectedScope, 'matching-claim'),
      ],
      expectedScope
    )

    assert.deepEqual(
      eligible.map((item) => item.claimId),
      ['matching-claim']
    )
  })
})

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

function createSuggestionOwner(
  requestClient: ModelRequestClientApi,
  memories: MemoryRecallItem[],
  enabled = true,
  configured = true
): AssistanceService {
  // 夹具仅实现本场景的配置和模型解析入口；模型请求经真实产品 owner 拼装。
  const config: any = {
    chatConfig: { provider: 'openai', model: 'fixture-model', apiKey: '', baseURL: '' },
    systemConfig: {
      thinkingDepth: 'balanced',
      auxiliaryModels: {
        chatSuggestions: {
          enabled,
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
    assertAccess: () => {},
    modelResolver,
    requests: requestClient,
    readSuggestionMemories: (request) =>
      readChatSuggestionMemories({ recall: () => memories }, request),
  })
}

void describe('chat suggestion request ownership', () => {
  for (const locale of ['zh-CN', 'en-US'] as const) {
    for (const phase of ['new-session', 'next-turn'] as const) {
      void test(`${locale} ${phase} carries the scene prompt, scoped memories and output schema`, async () => {
        const client = new SuggestionRequestRecorder()
        const owner = createSuggestionOwner(client.client, [
          ...Array.from({ length: 5 }, (_, index) => memory('project:/fixture', `claim-${index}`)),
          memory('project:/other', 'unrelated-memory'),
        ])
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
        assert.ok(!String(content).includes('unrelated-memory'))
        assert.equal(String(content).includes('fixture conversation'), phase === 'next-turn')
      })
    }
  }

  void test('insufficient scoped memory or a disabled task never reaches the generic client', async () => {
    const client = new SuggestionRequestRecorder()
    const payload = {
      sessionId: 'fixture-session',
      locale: 'en-US' as const,
      phase: 'new-session' as const,
      workspaceRoot: '/fixture',
    }
    await createSuggestionOwner(client.client, [
      memory('project:/other', 'foreign'),
    ]).generateSuggestions(payload)
    await createSuggestionOwner(client.client, [], false).generateSuggestions(payload)
    await createSuggestionOwner(
      client.client,
      Array.from({ length: 5 }, (_, i) => memory('project:/fixture', `memory-${i}`)),
      true,
      false
    ).generateSuggestions(payload)
    assert.equal(client.requests.length, 0)
  })
})
