/**
 * @test-meta
 * title: 记忆服务
 * summary: 服务 · 记忆：验证记忆服务的核心行为与回归场景。
 * area: services
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { LanguageModelV3GenerateResult } from '@ai-sdk/provider'
import { MockLanguageModelV3 } from 'ai/test'
import { test } from 'bun:test'

import { MemoryKinds } from '@velaros/core/constants/storage'
import { AppError } from '@velaros/core/error'
import type { MemoryRecord, MemoryUpsertInput } from '@velaros/core/types'

import { MemoryService } from '../../../main/memory/Service'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const MemoryServicePath = resolve(RootDir, 'main/memory/Service.ts')

function createMemoryRecord(input: MemoryUpsertInput): MemoryRecord {
  const now = Date.now()

  return {
    id: input.id ?? 'memory-from-chat-qa',
    kind: input.kind,
    title: input.title,
    summary: input.summary ?? '',
    content: input.content,
    source: input.source ?? '',
    tags: input.tags ?? [],
    metadata: input.metadata ?? {},
    indexStatus: 'partial',
    indexError: '',
    chunkCount: 1,
    indexTextHash: '',
    embeddingProvider: '',
    embeddingModel: '',
    archived: false,
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: now,
  }
}

function createMockGenerateResult(text: string): LanguageModelV3GenerateResult {
  return {
    content: [{ type: 'text', text }],
    finishReason: {
      unified: 'stop',
      raw: 'stop',
    },
    usage: {
      inputTokens: {
        total: 1,
        noCache: 1,
        cacheRead: 0,
        cacheWrite: 0,
      },
      outputTokens: {
        total: 1,
        text: 1,
        reasoning: 0,
      },
    },
    warnings: [],
  }
}

test('MemoryService keeps chat QA draft normalization typed without any escape hatches', () => {
  const source = readFileSync(MemoryServicePath, 'utf-8')

  assert.doesNotMatch(source, /memoryCategory\?: any/)
  assert.doesNotMatch(source, /memorySubtype\?: any/)
  assert.doesNotMatch(source, /confidence\?: any/)
  assert.doesNotMatch(source, /sensitivity\?: any/)
  assert.doesNotMatch(source, /normalizeGeneratedText\(value: any/)
  assert.doesNotMatch(source, /normalizeJsonObject\(value: any/)
})

test('createMemoryFromChatQa saves fallback memory when summary generation fails', async () => {
  const captured: { input?: MemoryUpsertInput } = {}
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      captured.input = input
      return createMemoryRecord(input)
    },
  }
  const service = new MemoryService(
    memoryDomainService as any,
    {} as any,
    {
      get chatConfig() {
        return {
          provider: 'openai',
          model: 'gpt-4o-mini',
          apiKey: '',
          baseURL: '',
        }
      },
      get systemConfig() {
        return {
          providerRuntimeConfigs: [],
          openRouter: {
            useFreeModelsForDebug: false,
            allowedModels: [],
          },
        }
      },
    } as any
  )

  ;(service as any).modelResolver = {
    resolve: async () => {
      throw { error: 'Invalid JSON response' }
    },
  }

  const result = await service.createMemoryFromChatQa({
    sessionId: 'session-1',
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-1',
    question: '如何修复保存记忆按钮？',
    answer: '应该在模型生成失败时使用本地摘要继续保存。这样按钮不会因为供应商返回异常而失败。',
  })

  assert.ok(captured.input)
  const input = captured.input

  assert.ok(result.memory)
  assert.equal(result.memory.id, 'memory-from-chat-qa')
  assert.equal(input.kind, MemoryKinds.SESSION)
  assert.equal(input.title, '问答：如何修复保存记忆按钮？')
  assert.equal(
    input.summary,
    '应该在模型生成失败时使用本地摘要继续保存。这样按钮不会因为供应商返回异常而失败。'
  )
  assert.match(input.content, /问题：如何修复保存记忆按钮？/)
  assert.match(input.content, /回答摘要：应该在模型生成失败时使用本地摘要继续保存。/)
  assert.equal(input.metadata?.['sourceKind'], 'chat-qa-summary')
  assert.equal(input.metadata?.['sessionId'], 'session-1')
})

test('createMemoryFromChatQa does not over-trust invalid model draft template fields', async () => {
  const captured: { input?: MemoryUpsertInput } = {}
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      captured.input = input
      return createMemoryRecord(input)
    },
  }
  const generatedJson = JSON.stringify({
    title: '记忆模板边界',
    summary: '模型输出非法模板字段时应回退。',
    content: '越界 confidence 不应被夹成满分可信度。',
    tags: ['memory'],
    memoryCategory: 'unsupported-category',
    memorySubtype: 'unsupported-subtype',
    confidence: 99,
    sensitivity: 'unsupported-sensitivity',
  })
  const model = new MockLanguageModelV3({
    doGenerate: async () => createMockGenerateResult(generatedJson),
    doStream: async () => {
      throw new Error('streaming generation should not be used')
    },
  })
  const service = new MemoryService(
    memoryDomainService as any,
    {} as any,
    {
      get chatConfig() {
        return {
          provider: 'openai',
          model: 'gpt-4o-mini',
          apiKey: '',
          baseURL: '',
        }
      },
      get systemConfig() {
        return {
          providerRuntimeConfigs: [],
          openRouter: {
            useFreeModelsForDebug: false,
            allowedModels: [],
          },
        }
      },
    } as any
  )

  ;(service as any).modelResolver = {
    resolve: async () => ({
      provider: () => model,
      providerId: 'openai',
      model: 'mock-model',
      resolutionSource: 'chat-config',
      resolutionTrace: [],
    }),
  }

  await service.createMemoryFromChatQa({
    sessionId: 'session-1',
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-1',
    question: '模型记忆字段异常怎么办？',
    answer: '应该使用本地安全默认值，不能把越界置信度保存成满分。',
  })

  assert.ok(captured.input)
  assert.equal(captured.input.metadata?.['memoryCategory'], 'semantic')
  assert.equal(captured.input.metadata?.['memorySubtype'], 'qa_summary')
  assert.equal(captured.input.metadata?.['sensitivity'], 'internal')
  assert.equal(captured.input.metadata?.['confidence'], 0.72)
})

test('createMemoryFromChatQa generates memory draft through structured model output', async () => {
  const captured: { input?: MemoryUpsertInput } = {}
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      captured.input = input
      return createMemoryRecord(input)
    },
  }
  const generatedJson = JSON.stringify({
    title: '结构化保存记忆',
    summary: '保存记忆摘要生成应使用结构化模型调用。',
    content: '切到结构化输出后，模型调用会携带 JSON schema 并稳定保存记忆。',
    tags: ['memory', 'structured'],
    memoryCategory: 'semantic',
    memorySubtype: 'qa_summary',
    confidence: 0.88,
    sensitivity: 'internal',
  })
  const model = new MockLanguageModelV3({
    doGenerate: async () => createMockGenerateResult(generatedJson),
    doStream: async () => {
      throw new Error('streaming generation should not be used')
    },
  })
  const service = new MemoryService(
    memoryDomainService as any,
    {} as any,
    {
      get chatConfig() {
        return {
          provider: 'openai',
          model: 'gpt-4o-mini',
          apiKey: '',
          baseURL: '',
        }
      },
      get systemConfig() {
        return {
          providerRuntimeConfigs: [],
          openRouter: {
            useFreeModelsForDebug: false,
            allowedModels: [],
          },
        }
      },
    } as any
  )

  ;(service as any).modelResolver = {
    resolve: async () => ({
      provider: () => model,
      providerId: 'openai',
      model: 'mock-model',
      resolutionSource: 'chat-config',
      resolutionTrace: [],
    }),
  }

  await service.createMemoryFromChatQa({
    sessionId: 'session-1',
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-1',
    question: '保存记忆摘要生成是否应该结构化？',
    answer: '应该切到结构化输出，避免自由文本 JSON 响应解析兼容问题。',
  })

  assert.equal(model.doGenerateCalls.length, 1)
  assert.equal(model.doStreamCalls.length, 0)
  assert.equal(model.doGenerateCalls[0]?.responseFormat?.type, 'json')
  assert.ok(
    model.doGenerateCalls[0]?.responseFormat &&
      'schema' in model.doGenerateCalls[0].responseFormat &&
      model.doGenerateCalls[0].responseFormat.schema
  )
  assert.ok(captured.input)
  assert.equal(captured.input.title, '结构化保存记忆')
  assert.equal(captured.input.summary, '保存记忆摘要生成应使用结构化模型调用。')
  assert.equal(
    captured.input.content,
    '切到结构化输出后，模型调用会携带 JSON schema 并稳定保存记忆。'
  )
  assert.deepEqual(captured.input.tags, ['chat', 'qa', 'chat-qa-summary', 'memory', 'structured'])
  assert.equal(captured.input.metadata?.['memoryTemplateVersion'], 1)
  assert.equal(captured.input.metadata?.['memoryCategory'], 'semantic')
  assert.equal(captured.input.metadata?.['memorySubtype'], 'qa_summary')
  assert.equal(captured.input.metadata?.['confidence'], 0.88)
  assert.equal(captured.input.metadata?.['sensitivity'], 'internal')
  assert.deepEqual(captured.input.metadata?.['evidence'], [
    {
      type: 'chat-message',
      sessionId: 'session-1',
      messageIds: ['user-1', 'assistant-1'],
    },
  ])
})

test('createMemoryFromChatQa promotes a working-agreement draft to global feedback', async () => {
  const captured: { input?: MemoryUpsertInput } = {}
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      captured.input = input
      return createMemoryRecord(input)
    },
  }
  // workingAgreement + projectRelevant:false：没有提升时会被项目相关性判定直接跳过，
  // 提升后应改写入全局 feedback。
  const generatedJson = JSON.stringify({
    shouldRemember: true,
    title: '协作约定：提交前先跑测试',
    summary: '以后提交前必须先运行测试',
    content: '用户要求：以后每次提交前都要先跑测试，再提交。',
    tags: ['workflow'],
    memoryCategory: 'procedural',
    memorySubtype: 'correction',
    confidence: 0.9,
    sensitivity: 'internal',
    projectRelevant: false,
    workingAgreement: true,
  })
  const model = new MockLanguageModelV3({
    doGenerate: async () => createMockGenerateResult(generatedJson),
    doStream: async () => {
      throw new Error('streaming generation should not be used')
    },
  })
  const service = new MemoryService(
    memoryDomainService as any,
    {} as any,
    {
      get chatConfig() {
        return { provider: 'openai', model: 'gpt-4o-mini', apiKey: '', baseURL: '' }
      },
      get systemConfig() {
        return {
          providerRuntimeConfigs: [],
          openRouter: { useFreeModelsForDebug: false, allowedModels: [] },
        }
      },
    } as any
  )

  ;(service as any).modelResolver = {
    resolve: async () => ({
      provider: () => model,
      providerId: 'openai',
      model: 'mock-model',
      resolutionSource: 'chat-config',
      resolutionTrace: [],
    }),
  }

  const result = await service.createMemoryFromChatQa({
    sessionId: 'session-1',
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-1',
    question: '提交流程要注意什么？',
    answer: '以后提交前都要先跑测试再提交。',
    targetKind: 'project',
    workspaceRoot: '/work/project-a',
    trigger: 'model',
  })

  assert.ok(result.memory)
  assert.ok(captured.input)
  assert.equal(captured.input.kind, MemoryKinds.FEEDBACK)
  assert.ok(captured.input.tags?.includes('feedback'))
  assert.equal(captured.input.metadata?.['workspaceRoot'], undefined)
})

test('createMemoryFromChatQa promotes an external-reference draft to global reference', async () => {
  const captured: { input?: MemoryUpsertInput } = {}
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      captured.input = input
      return createMemoryRecord(input)
    },
  }
  const generatedJson = JSON.stringify({
    shouldRemember: true,
    title: '监控面板入口',
    summary: '生产监控面板地址',
    content: '生产监控面板：https://dash.example.com/prod',
    tags: ['dashboard'],
    memoryCategory: 'semantic',
    memorySubtype: 'entity_profile',
    confidence: 0.9,
    sensitivity: 'internal',
    projectRelevant: false,
    externalReference: true,
  })
  const model = new MockLanguageModelV3({
    doGenerate: async () => createMockGenerateResult(generatedJson),
    doStream: async () => {
      throw new Error('streaming generation should not be used')
    },
  })
  const service = new MemoryService(
    memoryDomainService as any,
    {} as any,
    {
      get chatConfig() {
        return { provider: 'openai', model: 'gpt-4o-mini', apiKey: '', baseURL: '' }
      },
      get systemConfig() {
        return {
          providerRuntimeConfigs: [],
          openRouter: { useFreeModelsForDebug: false, allowedModels: [] },
        }
      },
    } as any
  )

  ;(service as any).modelResolver = {
    resolve: async () => ({
      provider: () => model,
      providerId: 'openai',
      model: 'mock-model',
      resolutionSource: 'chat-config',
      resolutionTrace: [],
    }),
  }

  const result = await service.createMemoryFromChatQa({
    sessionId: 'session-1',
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-1',
    question: '监控面板在哪？',
    answer: '生产监控面板在 https://dash.example.com/prod。',
    targetKind: 'project',
    workspaceRoot: '/work/project-a',
    trigger: 'model',
  })

  assert.ok(result.memory)
  assert.ok(captured.input)
  assert.equal(captured.input.kind, MemoryKinds.REFERENCE)
  assert.ok(captured.input.tags?.includes('reference'))
  assert.equal(captured.input.metadata?.['workspaceRoot'], undefined)
})

test('createMemoryFromChatQa falls back when chat QA draft generation times out', async () => {
  const captured: { input?: MemoryUpsertInput } = {}
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      captured.input = input
      return createMemoryRecord(input)
    },
  }
  const model = new MockLanguageModelV3({
    doGenerate: async ({ abortSignal }: any) =>
      new Promise<LanguageModelV3GenerateResult>((_resolve, reject) => {
        abortSignal?.addEventListener(
          'abort',
          () => reject(abortSignal.reason ?? new Error('aborted')),
          { once: true }
        )
      }),
    doStream: async () => {
      throw new Error('streaming generation should not be used')
    },
  })
  const service = new MemoryService(
    memoryDomainService as any,
    {} as any,
    {
      get chatConfig() {
        return {
          provider: 'openai',
          model: 'gpt-4o-mini',
          apiKey: '',
          baseURL: '',
        }
      },
      get systemConfig() {
        return {
          providerRuntimeConfigs: [],
          openRouter: {
            useFreeModelsForDebug: false,
            allowedModels: [],
          },
        }
      },
    } as any
  )
  ;(service as any).chatQaMemoryDraftTimeoutMs = 5
  ;(service as any).modelResolver = {
    resolve: async () => ({
      provider: () => model,
      providerId: 'openai',
      model: 'mock-model',
      resolutionSource: 'chat-config',
      resolutionTrace: [],
    }),
  }

  const result = await Promise.race([
    service.createMemoryFromChatQa({
      sessionId: 'session-1',
      userMessageId: 'user-1',
      assistantMessageId: 'assistant-1',
      question: '记忆生成模型卡住怎么办？',
      answer: '应该超时后使用本地摘要继续保存。',
    }).then(() => 'completed' as const),
    new Promise<'timed-out'>((resolve) => setTimeout(() => resolve('timed-out'), 100)),
  ])

  assert.equal(result, 'completed')
  assert.ok(captured.input)
  assert.equal(captured.input.title, '问答：记忆生成模型卡住怎么办？')
})

test('createMemoryFromChatQa describes automatic windows and preserves all source evidence', async () => {
  const captured: { input?: MemoryUpsertInput } = {}
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      captured.input = input
      return createMemoryRecord(input)
    },
  }
  const generatedJson = JSON.stringify({
    shouldRemember: true,
    title: '自动记忆窗口',
    summary: '自动记忆应从多轮窗口提炼稳定事实。',
    content: '自动记忆窗口会保留完整消息证据，模型只判断长期复用价值。',
    tags: ['memory', 'window'],
    memoryCategory: 'episodic',
    memorySubtype: 'qa_summary',
    confidence: 0.86,
    sensitivity: 'internal',
    metadataPatch: {
      evidence: [{ type: 'chat-message' }],
    },
  })
  const model = new MockLanguageModelV3({
    doGenerate: async () => createMockGenerateResult(generatedJson),
    doStream: async () => {
      throw new Error('streaming generation should not be used')
    },
  })
  const service = new MemoryService(
    memoryDomainService as any,
    {} as any,
    {
      get chatConfig() {
        return {
          provider: 'openai',
          model: 'gpt-4o-mini',
          apiKey: '',
          baseURL: '',
        }
      },
      get systemConfig() {
        return {
          providerRuntimeConfigs: [],
          openRouter: {
            useFreeModelsForDebug: false,
            allowedModels: [],
          },
        }
      },
    } as any
  )

  ;(service as any).modelResolver = {
    resolve: async () => ({
      provider: () => model,
      providerId: 'openai',
      model: 'mock-model',
      resolutionSource: 'chat-config',
      resolutionTrace: [],
    }),
  }

  await service.createMemoryFromChatQa({
    sessionId: 'session-1',
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-4',
    sourceMessageIds: [
      'user-1',
      'assistant-1',
      'user-2',
      'assistant-2',
      'user-3',
      'assistant-3',
      'user-4',
      'assistant-4',
    ],
    question: '第 1 轮用户：\n记录项目背景\n\n第 2 轮用户：\n记录任务状态',
    answer: '第 1 轮助手：\n项目是 VelarOS。\n\n第 2 轮助手：\n自动记忆正在重构。',
    trigger: 'model',
    conversationTurnCount: 4,
  })

  assert.equal(model.doGenerateCalls.length, 1)
  assert.match(JSON.stringify(model.doGenerateCalls[0]), /连续多轮对话窗口/)
  assert.deepEqual(captured.input?.metadata?.['evidence'], [
    {
      type: 'chat-message',
      sessionId: 'session-1',
      messageIds: [
        'user-1',
        'assistant-1',
        'user-2',
        'assistant-2',
        'user-3',
        'assistant-3',
        'user-4',
        'assistant-4',
      ],
    },
  ])
})

test('createMemoryFromChatQa stores session lineage metadata for recall filtering', async () => {
  const captured: { input?: MemoryUpsertInput } = {}
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      captured.input = input
      return createMemoryRecord(input)
    },
  }
  const service = new MemoryService(memoryDomainService as any, {} as any, {} as any)

  await service.createMemoryFromChatQa({
    sessionId: 'session-1',
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-1',
    sourceMessageIds: ['user-1', 'assistant-1'],
    question: '这条记忆属于哪个分支？',
    answer: '它属于 branch-child，并且只能在 cp-1 之前的可见历史中召回。',
    trigger: 'manual',
    sessionLineage: {
      sessionId: 'session-1',
      activeBranchId: 'branch-child',
      visibleBranchIds: ['branch-child', 'branch-main'],
      activeCheckpointId: 'cp-1',
      cutoffTimestamp: 200,
    },
  })

  assert.equal(captured.input?.metadata?.sourceSessionId, 'session-1')
  assert.deepEqual(captured.input?.metadata?.sessionLineage, {
    schemaVersion: 1,
    sessionId: 'session-1',
    branchId: 'branch-child',
    visibleBranchIds: ['branch-child', 'branch-main'],
    activeCheckpointId: 'cp-1',
    cutoffTimestamp: 200,
    sourceMessageIds: ['user-1', 'assistant-1'],
  })
})

test('createMemoryFromChatQa drops depth-limited session lineage placeholders', async () => {
  const captured: { input?: MemoryUpsertInput } = {}
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      captured.input = input
      return createMemoryRecord(input)
    },
  }
  const service = new MemoryService(memoryDomainService as any, {} as any, {} as any)

  await service.createMemoryFromChatQa({
    sessionId: 'session-1',
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-1',
    sourceMessageIds: ['user-1', 'assistant-1'],
    question: '这条记忆属于哪个分支？',
    answer: '它属于 branch-child。',
    trigger: 'manual',
    sessionLineage: {
      sessionId: 'session-1',
      activeBranchId: 'branch-child',
      visibleBranchIds: ['[Depth limit reached]', 'branch-main', ' branch-main '],
      activeCheckpointId: '[Depth limit reached]',
      cutoffTimestamp: 200,
    },
  })

  const lineage = captured.input?.metadata?.sessionLineage as Record<string, unknown>
  assert.equal(lineage.branchId, 'branch-child')
  assert.deepEqual(lineage.visibleBranchIds, ['branch-main'])
  assert.equal(lineage.activeCheckpointId, undefined)
})

test('createMemoryFromChatQa stores automatic project windows into the scoped project memory without merge search', async () => {
  const captured: { input?: MemoryUpsertInput } = {}
  let searchCalls = 0
  const memoryDomainService = {
    getMemory: async (id: string) => {
      if (id.startsWith('project:')) return createMemoryRecord({
          id,
          kind: MemoryKinds.PROJECT,
          title: '项目：velaros',
          summary: '已有项目索引',
          content: '项目初始索引\n\n工作区\n/work/velaros',
          source: 'agent:project-memory',
          tags: ['coding', 'project-memory', 'velaros'],
          metadata: {
            workspaceRoot: '/work/velaros',
            projectName: 'velaros',
            projectInitialIndex: { fingerprint: 'initial' },
          },
        })
      throw new AppError('NOT_FOUND', 'memory not found')
    },
    searchMemories: async () => {
      searchCalls += 1
      return []
    },
    upsertMemory: async (input: MemoryUpsertInput) => {
      captured.input = input
      return createMemoryRecord(input)
    },
  }
  const generatedJson = JSON.stringify({
    shouldRemember: true,
    projectRelevant: true,
    projectRelevanceReason: '内容讨论 VelarOS 当前工作区的项目记忆触发策略。',
    title: '项目记忆按工作区写入',
    summary: '自动项目记忆应写入当前工作区对应的 project memory。',
    content: '项目记忆触发不再依赖内容启发式，而由当前项目工作区决定。',
    tags: ['project-memory', 'workspace'],
    memoryCategory: 'semantic',
    memorySubtype: 'project_decision',
    confidence: 0.9,
    sensitivity: 'internal',
  })
  const model = new MockLanguageModelV3({
    doGenerate: async () => createMockGenerateResult(generatedJson),
    doStream: async () => {
      throw new Error('streaming generation should not be used')
    },
  })
  const service = new MemoryService(
    memoryDomainService as any,
    {} as any,
    {
      get chatConfig() {
        return {
          provider: 'openai',
          model: 'gpt-4o-mini',
          apiKey: '',
          baseURL: '',
        }
      },
      get systemConfig() {
        return {
          providerRuntimeConfigs: [],
          openRouter: {
            useFreeModelsForDebug: false,
            allowedModels: [],
          },
        }
      },
    } as any
  )

  ;(service as any).modelResolver = {
    resolve: async () => ({
      provider: () => model,
      providerId: 'openai',
      model: 'mock-model',
      resolutionSource: 'chat-config',
      resolutionTrace: [],
    }),
  }

  await service.createMemoryFromChatQa({
    sessionId: 'session-1',
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-4',
    question: '第 1 轮用户：\n项目记忆触发怎么改？',
    answer: '第 1 轮助手：\n通过当前项目工作区决定，并直接写入 project memory。',
    trigger: 'model',
    targetKind: MemoryKinds.PROJECT,
    workspaceRoot: '/work/velaros',
    conversationTurnCount: 4,
  })

  assert.equal(model.doGenerateCalls.length, 1)
  assert.match(JSON.stringify(model.doGenerateCalls[0]), /projectRelevant/)
  assert.match(JSON.stringify(model.doGenerateCalls[0]), /workspaceRoot：\/work\/velaros/)
  assert.equal(searchCalls, 0)
  assert.ok(captured.input)
  assert.match(captured.input.id ?? '', /^project:/)
  assert.equal(captured.input.kind, MemoryKinds.PROJECT)
  assert.equal(captured.input.source, 'agent:project-memory')
  assert.equal(captured.input.metadata?.workspaceRoot, '/work/velaros')
  assert.equal(captured.input.metadata?.projectName, 'velaros')
  assert.deepEqual(captured.input.metadata?.projectInitialIndex, { fingerprint: 'initial' })
  assert.deepEqual(captured.input.metadata?.projectRelevance, {
    related: true,
    reason: '内容讨论 VelarOS 当前工作区的项目记忆触发策略。',
    checkedAt: captured.input.metadata?.generatedAt,
  })
  assert.match(captured.input.content, /项目初始索引/)
  assert.match(captured.input.content, /项目记忆触发不再依赖内容启发式/)
})

test('createMemoryFromChatQa skips automatic project memory when the draft is unrelated to the current workspace', async () => {
  let getMemoryCalled = false
  let upsertCalled = false
  let searchCalled = false
  const memoryDomainService = {
    getMemory: async () => {
      getMemoryCalled = true
      throw new AppError('NOT_FOUND', 'memory not found')
    },
    searchMemories: async () => {
      searchCalled = true
      return []
    },
    upsertMemory: async (input: MemoryUpsertInput) => {
      upsertCalled = true
      return createMemoryRecord(input)
    },
  }
  const generatedJson = JSON.stringify({
    shouldRemember: true,
    projectRelevant: false,
    projectRelevanceReason: '这轮内容讨论 AirJelly，与当前 VelarOS 工作区无关。',
    title: '其它项目偏好',
    summary: '其它项目的偏好不应写入当前项目记忆。',
    content: 'AirJelly 的列表滚动偏好不能沉淀到 VelarOS 项目记忆。',
    tags: ['other-project'],
    memoryCategory: 'semantic',
    memorySubtype: 'preference',
    confidence: 0.88,
    sensitivity: 'internal',
  })
  const model = new MockLanguageModelV3({
    doGenerate: async () => createMockGenerateResult(generatedJson),
    doStream: async () => {
      throw new Error('streaming generation should not be used')
    },
  })
  const service = new MemoryService(
    memoryDomainService as any,
    {} as any,
    {
      get chatConfig() {
        return {
          provider: 'openai',
          model: 'gpt-4o-mini',
          apiKey: '',
          baseURL: '',
        }
      },
      get systemConfig() {
        return {
          providerRuntimeConfigs: [],
          openRouter: {
            useFreeModelsForDebug: false,
            allowedModels: [],
          },
        }
      },
    } as any
  )

  ;(service as any).modelResolver = {
    resolve: async () => ({
      provider: () => model,
      providerId: 'openai',
      model: 'mock-model',
      resolutionSource: 'chat-config',
      resolutionTrace: [],
    }),
  }

  const result = await service.createMemoryFromChatQa({
    sessionId: 'session-1',
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-4',
    question: '第 1 轮用户：\nAirJelly 这边不要滚动动画。',
    answer: '第 1 轮助手：\n这属于 AirJelly 交互偏好，不应写入 VelarOS 项目记忆。',
    trigger: 'model',
    targetKind: MemoryKinds.PROJECT,
    workspaceRoot: '/work/velaros',
    conversationTurnCount: 4,
  })

  assert.equal(model.doGenerateCalls.length, 1)
  assert.match(JSON.stringify(model.doGenerateCalls[0]), /projectRelevant/)
  assert.match(JSON.stringify(model.doGenerateCalls[0]), /workspaceRoot：\/work\/velaros/)
  assert.equal(getMemoryCalled, false)
  assert.equal(searchCalled, false)
  assert.equal(upsertCalled, false)
  assert.equal(result.skipped, true)
  assert.equal(result.skipReason, '这轮内容讨论 AirJelly，与当前 VelarOS 工作区无关。')
})

test('createMemoryFromChatQa skips automatic memory when the model rejects the turn', async () => {
  let upsertCalled = false
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      upsertCalled = true
      return createMemoryRecord(input)
    },
  }
  const generatedJson = JSON.stringify({
    shouldRemember: false,
    skipReason: '这只是一次寒暄，没有长期记忆价值。',
    title: '',
    summary: '',
    content: '',
    tags: [],
  })
  const model = new MockLanguageModelV3({
    doGenerate: async () => createMockGenerateResult(generatedJson),
    doStream: async () => {
      throw new Error('streaming generation should not be used')
    },
  })
  const service = new MemoryService(
    memoryDomainService as any,
    {} as any,
    {
      get chatConfig() {
        return {
          provider: 'openai',
          model: 'gpt-4o-mini',
          apiKey: '',
          baseURL: '',
        }
      },
      get systemConfig() {
        return {
          providerRuntimeConfigs: [],
          openRouter: {
            useFreeModelsForDebug: false,
            allowedModels: [],
          },
        }
      },
    } as any
  )

  ;(service as any).modelResolver = {
    resolve: async () => ({
      provider: () => model,
      providerId: 'openai',
      model: 'mock-model',
      resolutionSource: 'chat-config',
      resolutionTrace: [],
    }),
  }

  const result = await service.createMemoryFromChatQa({
    sessionId: 'session-1',
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-1',
    question: '记住这个临时偏好：今天只讨论测试，不写入长期规则。',
    answer: '好的，这更像临时上下文，不应该长期保存。',
    trigger: 'model',
  })

  assert.equal(upsertCalled, false)
  assert.equal(model.doGenerateCalls.length, 1)
  assert.equal(model.doStreamCalls.length, 0)
  assert.equal(result.skipped, true)
  assert.equal(result.skipReason, '这只是一次寒暄，没有长期记忆价值。')
})

test('createMemoryFromChatQa lets structured model skip low-value automatic memory', async () => {
  let upsertCalled = false
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      upsertCalled = true
      return createMemoryRecord(input)
    },
  }
  const generatedJson = JSON.stringify({
    shouldRemember: false,
    skipReason: '模型判断这只是一次寒暄，没有长期记忆价值。',
    title: '',
    summary: '',
    content: '',
    tags: [],
  })
  const model = new MockLanguageModelV3({
    doGenerate: async () => createMockGenerateResult(generatedJson),
    doStream: async () => {
      throw new Error('streaming generation should not be used')
    },
  })
  const service = new MemoryService(
    memoryDomainService as any,
    {} as any,
    {
      get chatConfig() {
        return {
          provider: 'openai',
          model: 'gpt-4o-mini',
          apiKey: '',
          baseURL: '',
        }
      },
      get systemConfig() {
        return {
          providerRuntimeConfigs: [],
          openRouter: {
            useFreeModelsForDebug: false,
            allowedModels: [],
          },
        }
      },
    } as any
  )

  ;(service as any).modelResolver = {
    resolve: async () => ({
      provider: () => model,
      providerId: 'openai',
      model: 'mock-model',
      resolutionSource: 'chat-config',
      resolutionTrace: [],
    }),
  }

  const result = await service.createMemoryFromChatQa({
    sessionId: 'session-1',
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-1',
    question: '你好',
    answer: '你好！有什么我可以帮你的吗？',
    trigger: 'model',
    conversationTurnCount: 1,
  })

  assert.equal(upsertCalled, false)
  assert.equal(model.doGenerateCalls.length, 1)
  assert.equal(model.doStreamCalls.length, 0)
  assert.equal(result.skipped, true)
  assert.equal(result.skipReason, '模型判断这只是一次寒暄，没有长期记忆价值。')
})

test('createMemoryFromChatQa lets structured model skip greeting self-introductions', async () => {
  let upsertCalled = false
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      upsertCalled = true
      return createMemoryRecord(input)
    },
  }
  const generatedJson = JSON.stringify({
    shouldRemember: false,
    skipReason: '模型判断助手自我介绍不应写入长期记忆。',
    title: '',
    summary: '',
    content: '',
    tags: [],
  })
  const model = new MockLanguageModelV3({
    doGenerate: async () => createMockGenerateResult(generatedJson),
    doStream: async () => {
      throw new Error('streaming generation should not be used')
    },
  })
  const service = new MemoryService(
    memoryDomainService as any,
    {} as any,
    {
      get chatConfig() {
        return {
          provider: 'openai',
          model: 'gpt-4o-mini',
          apiKey: '',
          baseURL: '',
        }
      },
      get systemConfig() {
        return {
          providerRuntimeConfigs: [],
          openRouter: {
            useFreeModelsForDebug: false,
            allowedModels: [],
          },
        }
      },
    } as any
  )

  ;(service as any).modelResolver = {
    resolve: async () => ({
      provider: () => model,
      providerId: 'openai',
      model: 'mock-model',
      resolutionSource: 'chat-config',
      resolutionTrace: [],
    }),
  }

  const result = await service.createMemoryFromChatQa({
    sessionId: 'session-1',
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-1',
    question: '你好',
    answer: '你好，我是 Codex，可以帮你写代码、运行命令、排查项目问题。',
    trigger: 'model',
    conversationTurnCount: 1,
  })

  assert.equal(upsertCalled, false)
  assert.equal(model.doGenerateCalls.length, 1)
  assert.equal(model.doStreamCalls.length, 0)
  assert.equal(result.skipped, true)
  assert.equal(result.skipReason, '模型判断助手自我介绍不应写入长期记忆。')
})

test('createMemoryFromChatQa blocks sensitive automatic memory before model call', async () => {
  let upsertCalled = false
  let resolveCalled = false
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      upsertCalled = true
      return createMemoryRecord(input)
    },
  }
  const service = new MemoryService(
    memoryDomainService as any,
    {} as any,
    {
      get systemConfig() {
        return {}
      },
    } as any
  )

  ;(service as any).modelResolver = {
    resolve: async () => {
      resolveCalled = true
      throw new Error('model should not be called for secret candidates')
    },
  }

  const result = await service.createMemoryFromChatQa({
    sessionId: 'session-1',
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-1',
    question: '临时凭据 api_key: sk-abcdefghijklmnop',
    answer: '这看起来像敏感凭据，不应该写入长期记忆。',
    trigger: 'model',
    conversationTurnCount: 4,
  })

  assert.equal(resolveCalled, false)
  assert.equal(upsertCalled, false)
  assert.equal(result.skipped, true)
  assert.equal(result.skipReason, '这轮问答包含疑似凭据或敏感令牌，已跳过自动记忆。')
})

test('createMemoryFromChatQa skips automatic memory when confidence is too low', async () => {
  let upsertCalled = false
  const memoryDomainService = {
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      upsertCalled = true
      return createMemoryRecord(input)
    },
  }
  const generatedJson = JSON.stringify({
    shouldRemember: true,
    title: '低置信问答',
    summary: '这条问答可能没有长期价值。',
    content: '模型无法确认这条问答是否未来可复用。',
    tags: ['qa'],
    memoryCategory: 'semantic',
    memorySubtype: 'qa_summary',
    confidence: 0.4,
    sensitivity: 'internal',
  })
  const model = new MockLanguageModelV3({
    doGenerate: async () => createMockGenerateResult(generatedJson),
    doStream: async () => {
      throw new Error('streaming generation should not be used')
    },
  })
  const service = new MemoryService(
    memoryDomainService as any,
    {} as any,
    {
      get chatConfig() {
        return {
          provider: 'openai',
          model: 'gpt-4o-mini',
          apiKey: '',
          baseURL: '',
        }
      },
      get systemConfig() {
        return {
          providerRuntimeConfigs: [],
          openRouter: {
            useFreeModelsForDebug: false,
            allowedModels: [],
          },
        }
      },
    } as any
  )

  ;(service as any).modelResolver = {
    resolve: async () => ({
      provider: () => model,
      providerId: 'openai',
      model: 'mock-model',
      resolutionSource: 'chat-config',
      resolutionTrace: [],
    }),
  }

  const result = await service.createMemoryFromChatQa({
    sessionId: 'session-1',
    userMessageId: 'user-1',
    assistantMessageId: 'assistant-1',
    question: '刚才这个回答要记住吗？',
    answer: '不确定，只是临时讨论。',
    trigger: 'model',
  })

  assert.equal(upsertCalled, false)
  assert.equal(model.doGenerateCalls.length, 1)
  assert.equal(model.doStreamCalls.length, 0)
  assert.equal(result.skipped, true)
  assert.equal(result.skipReason, '模型判断这轮问答的长期复用价值不足，已跳过自动记忆。')
})

test('approveMemoryCandidate promotes candidate into session, project, and task memories', async () => {
  const candidate = createMemoryRecord({
    id: 'candidate:memory-1',
    kind: MemoryKinds.SESSION,
    title: '待确认：实现项目记忆闭环',
    summary: '待确认的编码沉淀涉及 2 个文件：验证状态尚未通过',
    content: [
      '候选状态',
      'needs_review',
      '',
      '任务',
      '实现项目记忆闭环',
      '',
      '变更路径',
      'src/main/memory/Service.ts',
      'packages/agent-runtime/src/agent/memory/persistence.ts',
      '',
      '结果',
      '候选确认后需要进入项目和任务级召回。',
      '',
      '处理建议',
      '确认准确后再提升为正式项目/任务/会话记忆；如果不准确，可以删除该候选。',
    ].join('\n'),
    source: 'agent:coding-memory-candidate',
    tags: ['coding', 'memory-candidate', 'needs-review'],
    metadata: {
      workspaceRoot: '/work/velaros',
      taskKey: 'memory-loop',
      task: '实现项目记忆闭环',
      changedPaths: [
        'src/main/memory/Service.ts',
        'packages/agent-runtime/src/agent/memory/persistence.ts',
      ],
      structuralPaths: ['src/main/memory'],
      verificationNotes: ['passed bun run scripts:run typecheck:web'],
      symbolHints: ['approveMemoryCandidate'],
      suggestedToolFlow: ['read', 'edit', 'test'],
      promoteTargets: ['session', 'project', 'task'],
      reviewState: 'needs_review',
    },
  })
  const upserts: MemoryUpsertInput[] = []
  const memoryDomainService = {
    getMemory: async (id: string) => {
      if (id === candidate.id) return candidate
      if (id.startsWith('project:')) return createMemoryRecord({
          id,
          kind: MemoryKinds.PROJECT,
          title: '项目：velaros',
          summary: '已有项目记忆',
          content: '已有项目索引',
          source: 'agent:project-memory',
          tags: ['coding', 'project-memory', 'velaros'],
          metadata: {
            workspaceRoot: '/work/velaros',
            projectName: 'velaros',
            projectInitialIndex: true,
            recentSessions: ['旧任务 | 文件：old.ts | 已验证'],
            focusPaths: ['old.ts'],
          },
        })
      throw new AppError('NOT_FOUND', 'memory not found')
    },
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      upserts.push(input)
      return createMemoryRecord(input)
    },
  }
  const service = new MemoryService(memoryDomainService as any, {} as any, {} as any)

  const result = await service.approveMemoryCandidate(candidate.id)

  assert.equal(result.id, candidate.id)
  assert.equal(result.source, 'agent:coding-session')
  assert.equal(upserts.length, 3)

  const [projectInput, taskInput, sessionInput] = upserts
  assert.equal(projectInput?.kind, MemoryKinds.PROJECT)
  assert.equal(projectInput?.source, 'agent:project-memory')
  assert.equal(projectInput?.metadata?.workspaceRoot, '/work/velaros')
  assert.equal(projectInput?.metadata?.projectInitialIndex, true)
  assert.deepEqual(projectInput?.metadata?.lastChangedPaths, [
    'src/main/memory/Service.ts',
    'packages/agent-runtime/src/agent/memory/persistence.ts',
  ])
  assert.deepEqual(projectInput?.metadata?.focusPaths, [
    'src/main/memory/Service.ts',
    'packages/agent-runtime/src/agent/memory/persistence.ts',
    'src/main/memory',
    'old.ts',
  ])
  assert.deepEqual(projectInput?.metadata?.approvedSessionIds, [candidate.id])
  assert.match(projectInput?.content ?? '', /最近已确认的编码会话/)

  assert.equal(taskInput?.kind, MemoryKinds.TASK)
  assert.equal(taskInput?.source, 'agent:task-memory')
  assert.equal(taskInput?.metadata?.taskKey, 'memory-loop')
  assert.deepEqual(taskInput?.metadata?.symbolHints, ['approveMemoryCandidate'])

  assert.equal(sessionInput?.id, candidate.id)
  assert.equal(sessionInput?.kind, MemoryKinds.SESSION)
  assert.equal(sessionInput?.source, 'agent:coding-session')
  assert.equal(sessionInput?.metadata?.reviewState, 'approved')
  assert.match(sessionInput?.content ?? '', /确认状态\napproved/)
})

test('approveMemoryCandidate deduplicates approved coding shared metadata consistently for project and task scopes', async () => {
  const task = '收敛 approved coding shared fields'
  const latestOutcome = '共享字段统一去重，并以本次确认为最新记录。'
  const candidate = createMemoryRecord({
    id: 'candidate:memory-dedupe',
    kind: MemoryKinds.SESSION,
    title: `待确认：${task}`,
    summary: '待确认的编码沉淀涉及 MemoryService 共享字段合并',
    content: [
      '候选状态',
      'needs_review',
      '',
      '任务',
      task,
      '',
      '变更路径',
      'src/main/memory/Service.ts',
      'src/test/services/memory/MemoryService.test.ts',
      '',
      '结果',
      latestOutcome,
      '',
      '处理建议',
      '确认准确后再提升为正式项目/任务/会话记忆；如果不准确，可以删除该候选。',
    ].join('\n'),
    source: 'agent:coding-memory-candidate',
    tags: ['coding', 'memory-candidate', 'needs-review'],
    metadata: {
      workspaceRoot: '/work/velaros',
      taskKey: 'shared-approval-fields',
      task,
      changedPaths: [
        'src/main/memory/Service.ts',
        'src/test/services/memory/MemoryService.test.ts',
      ],
      structuralPaths: ['src/main/memory', 'src/test/services/memory'],
      verificationNotes: [
        'passed bun test src/test/services/memory/MemoryService.test.ts',
        'passed bun run scripts:run typecheck:node',
        'passed bun test src/test/services/memory/MemoryService.test.ts',
      ],
      symbolHints: [
        'buildApprovedProjectMemory',
        'buildApprovedTaskMemory',
        'buildApprovedProjectMemory',
      ],
      suggestedToolFlow: ['rg', 'apply_patch', 'bun test', 'rg'],
      promoteTargets: ['session', 'project', 'task'],
      reviewState: 'needs_review',
    },
  })
  const sharedDuplicateMetadata = {
    recentSessions: [
      '旧任务 | 文件：old.ts | 已验证',
      '旧任务 | 文件：old.ts | 已验证',
      '更旧任务 | 文件：older.ts | 已验证',
    ],
    focusPaths: ['src/main/memory/Service.ts', 'src/main/memory/Service.ts', 'old.ts'],
    structuralPaths: ['src/main/memory', 'src/main/memory', 'old-structure'],
    verificationCommands: [
      'bun run scripts:run typecheck:node',
      'bun run scripts:run typecheck:node',
      'bun run lint',
    ],
    preferredToolFlow: ['rg', 'rg', 'sed'],
    symbolHints: ['buildApprovedProjectMemory', 'buildApprovedProjectMemory', 'oldSymbol'],
    outcomeHighlights: [latestOutcome, '旧结果', '旧结果'],
    approvedSessionIds: [candidate.id, candidate.id, 'candidate:older'],
  }
  const upserts: MemoryUpsertInput[] = []
  const memoryDomainService = {
    getMemory: async (id: string) => {
      if (id === candidate.id) return candidate
      if (id.startsWith('project:')) return createMemoryRecord({
          id,
          kind: MemoryKinds.PROJECT,
          title: '项目：velaros',
          summary: '已有项目记忆',
          content: '已有项目索引',
          source: 'agent:project-memory',
          tags: ['coding', 'project-memory', 'velaros'],
          metadata: {
            workspaceRoot: '/work/velaros',
            projectName: 'velaros',
            ...sharedDuplicateMetadata,
          },
        })
      if (id.startsWith('task:')) return createMemoryRecord({
          id,
          kind: MemoryKinds.TASK,
          title: `任务：${task}`,
          summary: '已有任务记忆',
          content: '已有任务索引',
          source: 'agent:task-memory',
          tags: ['coding', 'task-memory'],
          metadata: {
            workspaceRoot: '/work/velaros',
            taskKey: 'shared-approval-fields',
            task,
            ...sharedDuplicateMetadata,
          },
        })
      throw new AppError('NOT_FOUND', 'memory not found')
    },
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      upserts.push(input)
      return createMemoryRecord(input)
    },
  }
  const service = new MemoryService(memoryDomainService as any, {} as any, {} as any)

  await service.approveMemoryCandidate(candidate.id)

  const [projectInput, taskInput] = upserts
  const expectedSharedMetadata = {
    recentSessions: [
      `${task} | 文件：src/main/memory/Service.ts, src/test/services/memory/MemoryService.test.ts | passed bun test src/test/services/memory/MemoryService.test.ts`,
      '旧任务 | 文件：old.ts | 已验证',
      '更旧任务 | 文件：older.ts | 已验证',
    ],
    focusPaths: [
      'src/main/memory/Service.ts',
      'src/test/services/memory/MemoryService.test.ts',
      'src/main/memory',
      'src/test/services/memory',
      'old.ts',
    ],
    structuralPaths: ['src/main/memory', 'src/test/services/memory', 'old-structure'],
    verificationCommands: [
      'bun test src/test/services/memory/MemoryService.test.ts',
      'bun run scripts:run typecheck:node',
      'bun run lint',
    ],
    preferredToolFlow: ['rg', 'apply_patch', 'bun test', 'sed'],
    symbolHints: ['buildApprovedProjectMemory', 'buildApprovedTaskMemory', 'oldSymbol'],
    outcomeHighlights: [latestOutcome, '旧结果'],
    approvedSessionIds: [candidate.id, 'candidate:older'],
  }
  for (const [key, expectedValue] of Object.entries(expectedSharedMetadata)) {
    assert.deepEqual(projectInput?.metadata?.[key], expectedValue, `project ${key}`)
    assert.deepEqual(taskInput?.metadata?.[key], expectedValue, `task ${key}`)
  }
})

test('approveMemoryCandidate rejects non-review memories', async () => {
  const memory = createMemoryRecord({
    id: 'session:1',
    kind: MemoryKinds.SESSION,
    title: '普通记忆',
    summary: '普通记忆',
    content: '无需审批',
    source: 'agent:coding-session',
    tags: ['coding'],
    metadata: {},
  })
  let upsertCalled = false
  const memoryDomainService = {
    getMemory: async () => memory,
    searchMemories: async () => [],
    upsertMemory: async (input: MemoryUpsertInput) => {
      upsertCalled = true
      return createMemoryRecord(input)
    },
  }
  const service = new MemoryService(memoryDomainService as any, {} as any, {} as any)

  await assert.rejects(
    () => service.approveMemoryCandidate(memory.id),
    (error) => error instanceof AppError && error.code === 'VALIDATION'
  )
  assert.equal(upsertCalled, false)
})
