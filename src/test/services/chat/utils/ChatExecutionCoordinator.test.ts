/**
 * @test-meta
 * title: 聊天执行协调器
 * summary: 服务 · 聊天：验证聊天执行协调器的核心行为与回归场景。
 * area: services
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'
import type { BrowserWindow } from 'electron'

import {
  ChatMessageHelper,
  CompactionSummaryMarker,
  contextPipelineFactory,
} from '@velaros/agent-runtime'
import { DefaultSystemConfig } from '@velaros/core/constants/config'
import type {
  ChatContextEvidenceRecord,
  ChatSendRequest,
  SerializedMessage,
  ToolPermission,
} from '@velaros/core/types'
import { IpcChannel } from '@velaros/ipc'

import { ChatExecutionCoordinator } from '../../../../main/chat/ExecutionCoordinator'
import type { SoloExecutionService } from '../../../../main/execution/Solo'
import { embeddingChatProviderContext } from '../../../../main/memory/EmbeddingChatProviderContext'

type SoloRunParams = Parameters<SoloExecutionService['run']>[0]

function createCoordinator(input: {
  soloRun?: SoloExecutionService['run']
  permissions?: ToolPermission[]
  systemConfig?: ReturnType<typeof createSystemConfig>
  chatConfig?: {
    provider: string
    model: string
    apiKey: string
    baseURL: string
    systemPromptAppend: string
  }
}): ChatExecutionCoordinator {
  return new ChatExecutionCoordinator(
    {
      run: input.soloRun ?? (async () => ({}) as any),
    } as any,
    {
      run: async () => ({}) as any,
    } as any,
    new ChatMessageHelper(),
    {
      resolveGrantedPermissions: () => input.permissions ?? [],
    } as any,
    {
      get chatConfig() {
        return (
          input.chatConfig ?? {
            provider: 'openrouter',
            model: 'deepseek/deepseek-v3.2',
            apiKey: '',
            baseURL: '',
            systemPromptAppend: '',
          }
        )
      },
      get systemConfig() {
        return input.systemConfig ?? createSystemConfig()
      },
    } as any
  )
}

function setTestLogger(): void {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    }),
  })
}

function createWindow(
  id: number,
  sent: Array<{ channel: string; payload: unknown }> = []
): BrowserWindow {
  return {
    id,
    isDestroyed: () => false,
    webContents: {
      send: (channel: string, payload: unknown) => {
        sent.push({ channel, payload })
      },
    },
  } as any
}

function createUserMessage(text: string): SerializedMessage {
  return {
    role: 'user',
    textBlocks: [text],
    toolCalls: [],
  }
}

function createSystemConfig(thinkingDepth: 'fast' | 'balanced' | 'deep' = 'balanced') {
  return {
    ...DefaultSystemConfig,
    thinkingDepth,
  }
}

test('context pipeline factory records profile stages and budget lanes', () => {
  const pipeline = contextPipelineFactory.createRun('manual-aggressive', {
    completedStages: ['usage-telemetry', 'summary-assembler'],
    skippedStages: {
      'dynamic-discovery': 'Pre-send retrieval is skipped during manual persisted compaction.',
    },
  })

  const dynamicDiscovery = pipeline.stages.find((stage) => stage.id === 'dynamic-discovery')
  const recentTurns = pipeline.budgetLanes.find((lane) => lane.id === 'recent-turns')

  assert.equal(pipeline.profile, 'manual-aggressive')
  assert.equal(dynamicDiscovery?.status, 'skipped')
  assert.ok((recentTurns?.maxPercent ?? 0) >= 42)
})

test('ChatExecutionCoordinator.compactContextView 用 workspaceTruth 把已过期的 file-read 降级，不再注回 excerpt', async () => {
  setTestLogger()
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async () => ({}) as any,
    } as any,
    {
      run: async () => ({}) as any,
    } as any,
    new ChatMessageHelper(),
    { resolveGrantedPermissions: () => [] } as any,
    {
      get chatConfig() {
        return {
          provider: 'openrouter',
          model: 'deepseek/deepseek-v3.2',
          apiKey: '',
          baseURL: '',
          systemPromptAppend: '',
        }
      },
      get systemConfig() {
        return createSystemConfig()
      },
    } as any
  )
  const messages = Array.from({ length: 8 }, (_item, index) =>
    createUserMessage(`older turn ${index}\n${'implementation context '.repeat(220)}`)
  )
  const evidenceLedger: ChatContextEvidenceRecord[] = [
    {
      id: 'read-stale-1',
      toolCallId: 'read-stale-1',
      toolName: 'ws_read',
      kind: 'file-read',
      importance: 'pinned',
      lifecycle: 'pinned',
      createdAt: 123,
      summary: 'Fresh read /repo/src/stale.ts @ rev-old',
      path: '/repo/src/stale.ts',
      revision: 'rev-old',
      contentHash: 'fnv1a32:stale',
      excerpt: 'const sensitiveExcerpt = "stale snapshot must not survive reconcile"',
      freshness: 'fresh',
      score: 0.98,
    },
  ]

  const result = await coordinator.compactContextView({
    sessionId: 'session-workspace-truth',
    messages,
    sourceMessageCount: messages.length,
    trigger: 'manual',
    model: 'deepseek/deepseek-v3.2',
    contextWindow: 800,
    minPercent: 1,
    evidenceLedger,
    workspaceTruth: {
      workspaceRevisionByPath: { '/repo/src/stale.ts': 'rev-new' },
      workspaceExternallyTouchedPaths: [],
    },
  })

  assert.equal(result.compacted, true)
  const compactedText =
    result.view?.messages
      .map((message) =>
        typeof message.content === 'string' ? message.content : JSON.stringify(message.content)
      )
      .join('\n') ?? ''
  // 关键断言：reconcileEvidenceFreshness 必须真的生效——过期 read 的 excerpt 不能出现在最终视图里。
  assert.equal(
    compactedText.includes('sensitiveExcerpt'),
    false,
    'workspaceTruth 给到时，已过期 file-read 的 excerpt 不能仍被作为 fresh 注回'
  )
  const reread = result.view?.evidenceLedger.find((r) => r.path === '/repo/src/stale.ts')
  assert.equal(reread?.lifecycle, 'reread-required', '过期 file-read 必须被降级为 reread-required')
})

test('ChatExecutionCoordinator keeps pinned evidence inline when compacting context', async () => {
  setTestLogger()
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async () => ({}) as any,
    } as any,
    {
      run: async () => ({}) as any,
    } as any,
    new ChatMessageHelper(),
    { resolveGrantedPermissions: () => [] } as any,
    {
      get chatConfig() {
        return {
          provider: 'openrouter',
          model: 'deepseek/deepseek-v3.2',
          apiKey: '',
          baseURL: '',
          systemPromptAppend: '',
        }
      },
      get systemConfig() {
        return createSystemConfig()
      },
    } as any
  )
  const messages = Array.from({ length: 8 }, (_item, index) =>
    createUserMessage(`older turn ${index}\n${'implementation context '.repeat(220)}`)
  )
  const evidenceLedger: ChatContextEvidenceRecord[] = [
    {
      id: 'read-1:file-read:0',
      toolCallId: 'read-1',
      toolName: 'ws_read',
      kind: 'file-read',
      importance: 'pinned',
      lifecycle: 'pinned',
      createdAt: 123,
      summary: 'Fresh read /repo/src/app.ts @ rev-1',
      path: '/repo/src/app.ts',
      revision: 'rev-1',
      contentHash: 'fnv1a32:test',
      excerpt: 'export const answer = 42',
      score: 0.98,
    },
  ]

  const result = await coordinator.compactContextView({
    sessionId: 'session-compaction-evidence',
    messages,
    sourceMessageCount: messages.length,
    trigger: 'manual',
    model: 'deepseek/deepseek-v3.2',
    contextWindow: 800,
    minPercent: 1,
    evidenceLedger,
  })
  const compactedText = result.view?.messages
    .map((message) =>
      typeof message.content === 'string' ? message.content : JSON.stringify(message.content)
    )
    .join('\n')

  assert.equal(result.compacted, true)
  assert.equal(result.view?.evidenceLedger.length, 1)
  assert.ok((result.view?.retrievalHandles.length ?? 0) > 0)
  assert.ok((result.view?.debugTrace.length ?? 0) > 0)
  assert.equal(
    result.view?.debugTrace.some((entry) => entry.stage === 'dynamic-discovery'),
    true
  )
  assert.match(compactedText ?? '', /\[置顶执行证据]/)
  assert.match(compactedText ?? '', /\[动态检索句柄]/)
  assert.match(compactedText ?? '', /export const answer = 42/)
})

test('ChatExecutionCoordinator uses semantic summarizer for persisted context views when available', async () => {
  setTestLogger()
  let summarizeCalls = 0
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async () => ({}) as any,
    } as any,
    {
      run: async () => ({}) as any,
    } as any,
    new ChatMessageHelper(),
    { resolveGrantedPermissions: () => [] } as any,
    {
      get chatConfig() {
        return {
          provider: 'openrouter',
          model: 'deepseek/deepseek-v3.2',
          apiKey: '',
          baseURL: '',
          systemPromptAppend: '',
        }
      },
      get systemConfig() {
        return createSystemConfig()
      },
    } as any,
    async (input) => {
      summarizeCalls += 1
      assert.ok(input.olderMessages.length > 0)
      assert.ok((input.ruleSummary?.length ?? 0) > 0)
      return '模型语义摘要：保留了旧轮次里的关键决策和验证状态。'
    }
  )
  const messages = Array.from({ length: 8 }, (_item, index) =>
    createUserMessage(`older turn ${index}\n${'semantic compaction source '.repeat(220)}`)
  )

  const result = await coordinator.compactContextView({
    sessionId: 'session-semantic-context-view',
    messages,
    sourceMessageCount: messages.length,
    trigger: 'manual',
    model: 'deepseek/deepseek-v3.2',
    contextWindow: 800,
    minPercent: 1,
  })
  const compactedText =
    result.view?.messages
      .map((message) =>
        typeof message.content === 'string' ? message.content : JSON.stringify(message.content)
      )
      .join('\n') ?? ''

  assert.equal(result.compacted, true)
  assert.equal(summarizeCalls, 1)
  assert.match(compactedText, /模型语义摘要/)
})

test('ChatExecutionCoordinator falls back to local compaction when semantic summarizer fails', async () => {
  setTestLogger()
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async () => ({}) as any,
    } as any,
    {
      run: async () => ({}) as any,
    } as any,
    new ChatMessageHelper(),
    { resolveGrantedPermissions: () => [] } as any,
    {
      get chatConfig() {
        return {
          provider: 'openrouter',
          model: 'deepseek/deepseek-v3.2',
          apiKey: '',
          baseURL: '',
          systemPromptAppend: '',
        }
      },
      get systemConfig() {
        return createSystemConfig()
      },
    } as any,
    async () => {
      throw new Error('summarizer backend unavailable')
    }
  )
  const messages = Array.from({ length: 8 }, (_item, index) =>
    createUserMessage(`older turn ${index}\n${'semantic failure source '.repeat(220)}`)
  )

  const result = await coordinator.compactContextView({
    sessionId: 'session-semantic-fallback',
    messages,
    sourceMessageCount: messages.length,
    trigger: 'manual',
    model: 'deepseek/deepseek-v3.2',
    contextWindow: 800,
    minPercent: 1,
  })
  const semanticTrace = result.view?.debugTrace.find(
    (entry) => entry.stage === 'summary-assembler'
  )

  assert.equal(result.compacted, true)
  assert.equal(result.view?.pipeline.notes.some((note) => note.includes('语义摘要失败')), true)
  assert.equal(semanticTrace?.action, 'skip')
  assert.equal(semanticTrace?.metadata?.semanticSummaryStatus, 'failed')
})

test('ChatExecutionCoordinator falls back to local compaction when semantic summary drops anchors', async () => {
  setTestLogger()
  let summarizeCalls = 0
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async () => ({}) as any,
    } as any,
    {
      run: async () => ({}) as any,
    } as any,
    new ChatMessageHelper(),
    { resolveGrantedPermissions: () => [] } as any,
    {
      get chatConfig() {
        return {
          provider: 'openrouter',
          model: 'deepseek/deepseek-v3.2',
          apiKey: '',
          baseURL: '',
          systemPromptAppend: '',
        }
      },
      get systemConfig() {
        return createSystemConfig()
      },
    } as any,
    async (input) => {
      summarizeCalls += 1
      assert.ok(input.olderMessages.length > 0)
      assert.ok((input.ruleSummary?.length ?? 0) > 0)
      return '模型语义摘要：旧历史已经压缩。'
    }
  )
  const firstMessage =
    'Need to stabilize packages/agent-runtime/src/agent/history/compaction.ts and keep `bun run scripts:run typecheck:node` as verification. '
  const messages = [
    createUserMessage(`${firstMessage}${'anchor source '.repeat(1_500)}`),
    ...Array.from({ length: 7 }, (_item, index) =>
      createUserMessage(`recent conversation ${index}\n${'semantic fallback source '.repeat(220)}`)
    ),
  ]

  const result = await coordinator.compactContextView({
    sessionId: 'session-semantic-context-view-lossy',
    messages,
    sourceMessageCount: messages.length,
    trigger: 'manual',
    model: 'deepseek/deepseek-v3.2',
    contextWindow: 800,
    minPercent: 1,
  })
  const compactedText =
    result.view?.messages
      .map((message) =>
        typeof message.content === 'string' ? message.content : JSON.stringify(message.content)
      )
      .join('\n') ?? ''

  assert.equal(result.compacted, true)
  assert.equal(summarizeCalls, 1)
  assert.doesNotMatch(compactedText, /模型语义摘要：旧历史已经压缩/)
  assert.match(compactedText, /packages\/agent-runtime\/src\/agent\/history\/compaction\.ts/)
  assert.match(compactedText, /bun run scripts:run typecheck:node/)
})

test('ChatExecutionCoordinator stores generated context title separately from semantic summary text', async () => {
  setTestLogger()
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async () => ({}) as any,
    } as any,
    {
      run: async () => ({}) as any,
    } as any,
    new ChatMessageHelper(),
    { resolveGrantedPermissions: () => [] } as any,
    {
      get chatConfig() {
        return {
          provider: 'openrouter',
          model: 'deepseek/deepseek-v3.2',
          apiKey: '',
          baseURL: '',
          systemPromptAppend: '',
        }
      },
      get systemConfig() {
        return createSystemConfig()
      },
    } as any,
    async () => ({
      summary: '模型语义摘要：保留了旧轮次里的关键决策和验证状态。',
      title: '上下文标题自动生成',
    })
  )
  const messages = Array.from({ length: 8 }, (_item, index) =>
    createUserMessage(`older turn ${index}\n${'semantic title source '.repeat(220)}`)
  )

  const result = await coordinator.compactContextView({
    sessionId: 'session-semantic-context-title',
    messages,
    sourceMessageCount: messages.length,
    trigger: 'manual',
    model: 'deepseek/deepseek-v3.2',
    contextWindow: 800,
    minPercent: 1,
  })
  const compactedText =
    result.view?.messages
      .map((message) =>
        typeof message.content === 'string' ? message.content : JSON.stringify(message.content)
      )
      .join('\n') ?? ''

  assert.equal(result.compacted, true)
  assert.equal(result.view?.generatedTitle, '上下文标题自动生成')
  assert.match(compactedText, /模型语义摘要/)
  assert.equal(
    compactedText.includes('上下文标题自动生成'),
    false,
    'generatedTitle must not be injected into the model-visible summary message'
  )
})

test('ChatExecutionCoordinator routes chat requests into SoloExecutionService', async () => {
  setTestLogger()
  const captured: { soloParams?: SoloRunParams } = {}
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async (params: SoloRunParams) => {
        assert.equal(embeddingChatProviderContext.getProvider(), 'openrouter')
        assert.equal(embeddingChatProviderContext.isAnswerEmbeddingAllowed(), true)
        assert.equal(embeddingChatProviderContext.isManualEmbeddingAllowed(), false)
        captured.soloParams = params
        return {} as any
      },
    } as any,
    {
      run: async () => ({}) as any,
    } as any,
    new ChatMessageHelper(),
    {
      resolveGrantedPermissions: () => ['fs:read' as ToolPermission],
    } as any,
    {
      get chatConfig() {
        return {
          provider: 'openrouter',
          model: 'deepseek/deepseek-v3.2',
          apiKey: 'chat-key',
          baseURL: 'https://example.test/v1',
          systemPromptAppend: '',
        }
      },
      get systemConfig() {
        return createSystemConfig()
      },
    } as any
  )

  await coordinator.run(createWindow(42), {
    sessionId: 'session-1',
    locale: 'en-US',
    model: 'override-model',
    thinkingDepth: 'deep',
    orchestratorMode: 'off',
    developerContext: 'dev-workbench',
    messages: [createUserMessage('hello')],
  } satisfies ChatSendRequest)

  const soloParams = captured.soloParams
  assert.ok(soloParams)
  assert.equal(soloParams.sourceSessionId, 'session-1')
  assert.equal(soloParams.messages[0]?.role, 'user')
  assert.equal(soloParams.messages[0]?.content, 'hello')
  assert.equal(soloParams.config.model, 'override-model')
  assert.equal(soloParams.config.sessionId, 'session-1')
  assert.equal(soloParams.config.windowId, 42)
  assert.equal(soloParams.config.locale, 'en-US')
  assert.equal(soloParams.config.orchestratorMode, 'off')
  assert.equal(soloParams.config.thinkingDepth, 'fast')
  assert.equal(soloParams.config.runProfile, 'auto')
  assert.equal(soloParams.config.developerContext, 'dev-workbench')
  assert.deepEqual(soloParams.config.grantedPermissions, ['fs:read'])
  assert.equal(embeddingChatProviderContext.isAnswerEmbeddingAllowed(), false)
})

test('ChatExecutionCoordinator runs project context requests under their workspace root override', async () => {
  setTestLogger()
  const rootOverrideCalls: Array<{ sessionId: string; rootPath: string }> = []
  let captured: Nullable<SoloRunParams> = null
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async (params: SoloRunParams) => {
        captured = params
        return {} as any
      },
    } as any,
    {
      run: async () => ({}) as any,
    } as any,
    new ChatMessageHelper(),
    {
      resolveGrantedPermissions: () => [],
    } as any,
    {
      get chatConfig() {
        return {
          provider: 'openrouter',
          model: 'deepseek/deepseek-v3.2',
          apiKey: '',
          baseURL: '',
          systemPromptAppend: '',
        }
      },
      get systemConfig() {
        return createSystemConfig()
      },
    } as any,
    undefined,
    {
      runWithRootOverride: async (sessionId: string, rootPath: string, action: () => Promise<void>) => {
        rootOverrideCalls.push({ sessionId, rootPath })
        return action()
      },
    } as any
  )

  await coordinator.run(createWindow(42), {
    sessionId: 'session-1',
    locale: 'en-US',
    space: 'project',
    workspaceContextId: 'ctx-alpha',
    workspaceRoot: '/repo-alpha',
    developerContext: 'dev-workbench',
    messages: [createUserMessage('hello')],
  } satisfies ChatSendRequest)

  assert.ok(captured)
  assert.deepEqual(rootOverrideCalls, [
    {
      sessionId: 'session-1',
      rootPath: '/repo-alpha',
    },
  ])
})

test('ChatExecutionCoordinator uses session context view and appends newer messages', async () => {
  setTestLogger()
  const captured: { soloParams?: SoloRunParams } = {}
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async (params: SoloRunParams) => {
        captured.soloParams = params
        return {} as any
      },
    } as any,
    {
      run: async () => ({}) as any,
    } as any,
    new ChatMessageHelper(),
    { resolveGrantedPermissions: () => [] } as any,
    {
      get chatConfig() {
        return {
          provider: 'openrouter',
          model: 'deepseek/deepseek-v3.2',
          apiKey: '',
          baseURL: '',
          systemPromptAppend: '',
        }
      },
      get systemConfig() {
        return createSystemConfig()
      },
    } as any
  )
  const coveredUser = {
    ...createUserMessage('old user'),
    messageId: 'covered-user',
    timestamp: 100,
  }
  const coveredAssistant = {
    ...createUserMessage('old assistant surrogate'),
    messageId: 'covered-assistant',
    timestamp: 200,
  }

  await coordinator.run(createWindow(44), {
    sessionId: 'session-context-view',
    messages: [
      coveredUser,
      coveredAssistant,
      createUserMessage('new user'),
    ],
    modelContextView: {
      viewId: 'ctx-view-test',
      coveredMessageCount: 2,
      sourceLastMessageId: 'covered-assistant',
      sourceLastMessageTimestamp: 200,
      messages: [
        {
          role: 'assistant',
          content: `${CompactionSummaryMarker}\n- 目标：保持当前任务`,
        },
      ],
    },
  })

  const soloParams = captured.soloParams
  assert.ok(soloParams)
  assert.equal(soloParams.messages.length, 2)
  assert.equal(soloParams.messages[0]?.role, 'assistant')
  assert.equal(soloParams.messages[1]?.role, 'user')
  assert.equal(soloParams.messages[1]?.content, 'new user')
})

test('ChatExecutionCoordinator rejects malformed context view model messages', async () => {
  setTestLogger()
  const captured: { soloParams?: SoloRunParams } = {}
  const coordinator = createCoordinator({
    soloRun: async (params) => {
      captured.soloParams = params
      return {} as any
    },
  })
  const coveredUser = {
    ...createUserMessage('covered user'),
    messageId: 'covered-user',
    timestamp: 100,
  }

  await coordinator.run(createWindow(46), {
    sessionId: 'session-malformed-context-view',
    messages: [
      coveredUser,
      createUserMessage('new user'),
    ],
    modelContextView: {
      viewId: 'ctx-view-malformed',
      coveredMessageCount: 1,
      sourceLastMessageId: 'covered-user',
      sourceLastMessageTimestamp: 100,
      messages: [
        {
          role: 'assistant',
          content: { text: 'not a model message content' },
        },
      ],
    },
  } as ChatSendRequest)

  const soloParams = captured.soloParams
  assert.ok(soloParams)
  assert.equal(soloParams.messages.length, 2)
  assert.equal(soloParams.messages[0]?.role, 'user')
  assert.equal(soloParams.messages[0]?.content, 'covered user')
  assert.equal(soloParams.messages[1]?.role, 'user')
  assert.equal(soloParams.messages[1]?.content, 'new user')
})

test('ChatExecutionCoordinator ignores stale context view when covered boundary timestamp changed', async () => {
  setTestLogger()
  const captured: { soloParams?: SoloRunParams } = {}
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async (params: SoloRunParams) => {
        captured.soloParams = params
        return {} as any
      },
    } as any,
    {
      run: async () => ({}) as any,
    } as any,
    new ChatMessageHelper(),
    { resolveGrantedPermissions: () => [] } as any,
    {
      get chatConfig() {
        return {
          provider: 'openrouter',
          model: 'deepseek/deepseek-v3.2',
          apiKey: '',
          baseURL: '',
          systemPromptAppend: '',
        }
      },
      get systemConfig() {
        return createSystemConfig()
      },
    } as any
  )
  const staleBoundaryMessage = {
    ...createUserMessage('covered user'),
    messageId: 'covered-message',
    timestamp: 200,
  }

  await coordinator.run(createWindow(45), {
    sessionId: 'session-stale-context-view',
    messages: [
      staleBoundaryMessage,
      createUserMessage('new user'),
    ],
    modelContextView: {
      viewId: 'ctx-view-stale',
      coveredMessageCount: 1,
      sourceLastMessageId: 'covered-message',
      sourceLastMessageTimestamp: 100,
      messages: [
        {
          role: 'assistant',
          content: `${CompactionSummaryMarker}\n- 目标：旧摘要`,
        },
      ],
    },
  } as any)

  const soloParams = captured.soloParams
  assert.ok(soloParams)
  assert.equal(soloParams.messages.length, 2)
  assert.equal(soloParams.messages[0]?.role, 'user')
  assert.equal(soloParams.messages[0]?.content, 'covered user')
  assert.equal(soloParams.messages[1]?.role, 'user')
  assert.equal(soloParams.messages[1]?.content, 'new user')
})

test('ChatExecutionCoordinator uses request orchestration mode and request run profile', async () => {
  setTestLogger()
  const captured: { soloParams?: SoloRunParams } = {}
  const coordinator = createCoordinator({
    soloRun: async (params) => {
      captured.soloParams = params
      return {} as any
    },
  })

  await coordinator.run(createWindow(43), {
    sessionId: 'session-solo-coordinator',
    messages: [createUserMessage('touch two projects')],
    runProfile: 'balanced',
    orchestratorMode: 'on',
    thinkingDepth: 'fast',
    autoMemoryEnabled: false,
  } as any)

  assert.equal(captured.soloParams?.sourceSessionId, 'session-solo-coordinator')
  assert.equal(captured.soloParams?.config.runProfile, 'balanced')
  assert.equal(captured.soloParams?.config.thinkingDepth, 'balanced')
  assert.equal(captured.soloParams?.config.autoMemoryEnabled, true)
  assert.equal(captured.soloParams?.config.orchestratorMode, 'on')
})

test('ChatExecutionCoordinator forwards goal mode to SoloExecutionService', async () => {
  setTestLogger()
  const captured: { soloParams?: SoloRunParams } = {}
  const coordinator = createCoordinator({
    soloRun: async (params) => {
      captured.soloParams = params
      return {} as any
    },
  })

  await coordinator.run(createWindow(46), {
    sessionId: 'session-goal-mode',
    messages: [createUserMessage('run until the target is complete')],
    goalMode: true,
  })

  assert.equal(captured.soloParams?.config.goalMode, true)
})

test('ChatExecutionCoordinator does not forward legacy agent experience mode', async () => {
  setTestLogger()
  const captured: { soloParams?: SoloRunParams } = {}
  const coordinator = createCoordinator({
    soloRun: async (params) => {
      captured.soloParams = params
      return {} as any
    },
  })

  await coordinator.run(createWindow(80), {
    sessionId: 'session-unified-agent-mode',
    messages: [createUserMessage('run with unified mode')],
    agentExperienceMode: 'team',
  } as ChatSendRequest)

  assert.equal(captured.soloParams?.sourceSessionId, 'session-unified-agent-mode')
  assert.equal(
    'agentExperienceMode' in (captured.soloParams?.config as unknown as Record<string, unknown>),
    false
  )
})

test('ChatExecutionCoordinator uses unified execution with system run strategy', async () => {
  setTestLogger()
  const captured: { soloParams?: SoloRunParams } = {}
  const coordinator = createCoordinator({
    soloRun: async (params) => {
      captured.soloParams = params
      return {} as any
    },
    systemConfig: {
      ...createSystemConfig('deep'),
    },
  })

  await coordinator.run(createWindow(7), {
    sessionId: 'session-unified-system-depth',
    messages: [createUserMessage('build a plan')],
    runProfile: 'expanded',
    orchestratorMode: 'on',
  } as any)

  assert.equal(captured.soloParams?.config.runProfile, 'expanded')
  assert.equal(captured.soloParams?.config.thinkingDepth, 'deep')
  assert.equal(captured.soloParams?.config.orchestratorMode, 'on')
})

test('ChatExecutionCoordinator lets run profile defaults outrank legacy request strategy', async () => {
  setTestLogger()
  const captured: { soloParams?: SoloRunParams } = {}
  const coordinator = createCoordinator({
    soloRun: async (params) => {
      captured.soloParams = params
      return {} as any
    },
    chatConfig: {
      provider: 'openrouter',
      model: 'openrouter/auto',
      apiKey: 'key',
      baseURL: 'https://openrouter.ai/api/v1',
      systemPromptAppend: '',
    },
  })

  await coordinator.run(createWindow(17), {
    sessionId: 'session-request-depth',
    messages: [createUserMessage('run this')],
    runProfile: 'expanded',
    thinkingDepth: 'fast',
  } as any)

  assert.equal(captured.soloParams?.config.thinkingDepth, 'deep')
  assert.equal(captured.soloParams?.config.provider, 'openrouter')
})

test('ChatExecutionCoordinator derives expanded defaults for auto profile on 1M models', async () => {
  setTestLogger()
  const captured: { soloParams?: SoloRunParams } = {}
  const coordinator = createCoordinator({
    soloRun: async (params) => {
      captured.soloParams = params
      return {} as any
    },
    chatConfig: {
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      apiKey: 'key',
      baseURL: '',
      systemPromptAppend: '',
    },
  })

  await coordinator.run(createWindow(18), {
    sessionId: 'session-auto-expanded',
    messages: [createUserMessage('use the largest stable context')],
    runProfile: 'auto',
  } as any)

  assert.equal(captured.soloParams?.config.runProfile, 'auto')
  assert.equal(captured.soloParams?.config.thinkingDepth, 'deep')
  assert.equal(captured.soloParams?.config.toolSurfaceProfile, 'expert')
  assert.equal(captured.soloParams?.config.orchestratorMode, 'off')
})

test('ChatExecutionCoordinator ignores invalid legacy thinkingDepth on send requests', async () => {
  setTestLogger()
  const sent: Array<{ channel: string; payload: unknown }> = []
  let soloCalled = false
  const coordinator = createCoordinator({
    soloRun: async () => {
      soloCalled = true
      return {} as any
    },
  })

  await coordinator.run(createWindow(19, sent), {
    sessionId: 'session-invalid-depth',
    messages: [createUserMessage('hello')],
    thinkingDepth: 'not-a-depth' as ChatSendRequest['thinkingDepth'],
  })

  assert.equal(soloCalled, true)

  const streamEvents = sent
    .filter((entry) => entry.channel === IpcChannel.Chat_StreamEvent)
    .map(
      (entry) =>
        (
          entry.payload as {
            event: { type: string; payload?: { message?: string; code?: string } }
          }
        ).event
    )

  assert.ok(
    !streamEvents.some(
      (event) =>
        event.type === 'error' &&
        event.payload?.code === 'VALIDATION' &&
        event.payload?.message?.includes('ChatSendRequest.thinkingDepth')
    )
  )
})

test('ChatExecutionCoordinator routes non-OpenRouter providers through unified execution', async () => {
  setTestLogger()
  const captured: { soloParams?: SoloRunParams } = {}
  const coordinator = createCoordinator({
    soloRun: async (params) => {
      captured.soloParams = params
      return {} as any
    },
    chatConfig: {
      provider: 'openai',
      model: 'gpt-5.5',
      apiKey: 'key',
      baseURL: 'https://api.openai.com/v1',
      systemPromptAppend: '',
    },
  })

  await coordinator.run(createWindow(18), {
    sessionId: 'session-request-openai',
    messages: [createUserMessage('run this')],
    runProfile: 'expanded',
  } as any)

  assert.equal(captured.soloParams?.config.provider, 'openai')
  assert.equal(captured.soloParams?.config.model, 'gpt-5.5')
})

test('ChatExecutionCoordinator emits unknown execution errors into the stream', async () => {
  setTestLogger()
  const sent: Array<{ channel: string; payload: unknown }> = []
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async () => {
        throw new Error('unexpected model runtime failure')
      },
    } as any,
    {
      run: async () => ({}) as any,
    } as any,
    new ChatMessageHelper(),
    { resolveGrantedPermissions: () => [] } as any,
    {
      get chatConfig() {
        return {
          provider: 'openrouter',
          model: 'deepseek/deepseek-v3.2',
          apiKey: '',
          baseURL: '',
          systemPromptAppend: '',
        }
      },
      get systemConfig() {
        return createSystemConfig()
      },
    } as any
  )

  await coordinator.run(createWindow(8, sent), {
    sessionId: 'session-error',
    messages: [createUserMessage('trigger an error')],
  })

  const streamEvents = sent
    .filter((entry) => entry.channel === IpcChannel.Chat_StreamEvent)
    .map(
      (entry) =>
        (
          entry.payload as {
            event: { type: string; payload?: { kind?: string; message?: string } }
          }
        ).event
    )

  assert.equal(
    streamEvents.some((event) => event.type === 'state' && event.payload?.kind === 'error'),
    false
  )
  assert.ok(
    streamEvents.some(
      (event) =>
        event.type === 'error' && event.payload?.message === 'unexpected model runtime failure'
    )
  )
  assert.ok(streamEvents.some((event) => event.type === 'end'))
})
