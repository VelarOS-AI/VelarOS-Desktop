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
import { IpcChannel } from '@velaros/ipc'

import { ChatExecutionCoordinator } from '../../../../main/chat/ExecutionCoordinator'
import type { SoloExecutionService } from '../../../../main/execution/Solo'
import type { TeamExecutionService } from '../../../../main/execution/team/Service'
import type {
  ChatContextEvidenceRecord,
  ChatSendRequest,
  SerializedMessage,
  ToolPermission,
} from '../../../../shared/types'

type SoloRunParams = Parameters<SoloExecutionService['run']>[0]
type TeamRunParams = Parameters<TeamExecutionService['run']>[0]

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

function createSystemConfig(agentExperienceMode: 'solo' | 'team' = 'solo') {
  return {
    maxSteps: 8,
    teamMaxSteps: 30,
    teamWorkerMaxSteps: 12,
    agentExperienceMode,
    thinkingDepth: 'balanced' as const,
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

test('ChatExecutionCoordinator.compactContextView 用 workspaceTruth 把已过期的 file-read 降级，不再注回 excerpt', () => {
  setTestLogger()
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async () => ({} as any),
    } as any,
    {
      run: async () => ({} as any),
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
        return createSystemConfig('solo')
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
      toolName: 'velaros_workspace_read',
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

  const result = coordinator.compactContextView({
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
  const compactedText = result.view?.messages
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
  assert.equal(
    reread?.lifecycle,
    'reread-required',
    '过期 file-read 必须被降级为 reread-required'
  )
})

test('ChatExecutionCoordinator keeps pinned evidence inline when compacting context', () => {
  setTestLogger()
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async () => ({} as any),
    } as any,
    {
      run: async () => ({} as any),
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
        return createSystemConfig('solo')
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
      toolName: 'velaros_workspace_read',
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

  const result = coordinator.compactContextView({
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

test('ChatExecutionCoordinator routes solo mode requests into SoloExecutionService', async () => {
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
      run: async () => {
        throw new Error('team execution should not run')
      },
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
        return createSystemConfig('solo')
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
  assert.equal(soloParams.config.thinkingDepth, 'deep')
  assert.equal(soloParams.config.maxSteps, 8)
  assert.equal(soloParams.config.developerContext, 'dev-workbench')
  assert.deepEqual(soloParams.config.grantedPermissions, ['fs:read'])
})

test('ChatExecutionCoordinator lets request maxSteps override Solo runs', async () => {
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
      run: async () => {
        throw new Error('team execution should not run')
      },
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
        return createSystemConfig('solo')
      },
    } as any
  )

  await coordinator.run(createWindow(45), {
    sessionId: 'session-solo-maxsteps',
    messages: [createUserMessage('long solo task')],
    maxSteps: 300,
  })

  assert.equal(captured.soloParams?.config.maxSteps, 300)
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
      run: async () => {
        throw new Error('team execution should not run')
      },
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
        return createSystemConfig('solo')
      },
    } as any
  )

  await coordinator.run(createWindow(44), {
    sessionId: 'session-context-view',
    messages: [
      createUserMessage('old user'),
      createUserMessage('old assistant surrogate'),
      createUserMessage('new user'),
    ],
    modelContextView: {
      viewId: 'ctx-view-test',
      coveredMessageCount: 2,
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

test('ChatExecutionCoordinator routes Solo orchestrator requests into TeamExecutionService', async () => {
  setTestLogger()
  let soloCalled = false
  const captured: { teamParams?: TeamRunParams } = {}
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async () => {
        soloCalled = true
        return {} as any
      },
    } as any,
    {
      run: async (params: TeamRunParams) => {
        captured.teamParams = params
        return {} as any
      },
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
        return createSystemConfig('solo')
      },
    } as any
  )

  await coordinator.run(createWindow(43), {
    sessionId: 'session-solo-coordinator',
    messages: [createUserMessage('touch two projects')],
    runProfile: 'expanded',
    orchestratorMode: 'on',
    thinkingDepth: 'fast',
  })

  assert.equal(soloCalled, false)
  assert.equal(captured.teamParams?.sourceSessionId, 'session-solo-coordinator')
  assert.equal(captured.teamParams?.config.thinkingDepth, 'fast')
  assert.equal(captured.teamParams?.config.orchestratorMode, 'on')
  assert.equal(captured.teamParams?.config.maxSteps, 8)
})

test('ChatExecutionCoordinator routes team mode requests with validated thinking depth', async () => {
  setTestLogger()
  let thinkingDepth = ''
  let soloCalled = false
  const captured: { teamParams?: TeamRunParams } = {}
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async () => {
        soloCalled = true
        return {} as any
      },
    } as any,
    {
      run: async (params: TeamRunParams) => {
        captured.teamParams = params
        thinkingDepth = params.config.thinkingDepth ?? ''
        return {} as any
      },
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
        return {
          ...createSystemConfig('team'),
          thinkingDepth: 'deep' as const,
        }
      },
    } as any
  )

  await coordinator.run(createWindow(7), {
    sessionId: 'session-team',
    messages: [createUserMessage('build a plan')],
    runProfile: 'expanded',
    orchestratorMode: 'on',
    thinkingDepth: 'not-a-depth' as ChatSendRequest['thinkingDepth'],
  })

  assert.equal(soloCalled, false)
  assert.equal(thinkingDepth, 'deep')
  assert.equal(captured.teamParams?.config.orchestratorMode, 'off')
  assert.equal(captured.teamParams?.config.maxSteps, 30)
})

test('ChatExecutionCoordinator lets request agent mode override the hidden system default', async () => {
  setTestLogger()
  let soloCalled = false
  const captured: { teamParams?: TeamRunParams } = {}
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async () => {
        soloCalled = true
        return {} as any
      },
    } as any,
    {
      run: async (params: TeamRunParams) => {
        captured.teamParams = params
        return {} as any
      },
    } as any,
    new ChatMessageHelper(),
    { resolveGrantedPermissions: () => [] } as any,
    {
      get chatConfig() {
        return {
          provider: 'openrouter',
          model: 'openrouter/auto',
          apiKey: 'key',
          baseURL: 'https://openrouter.ai/api/v1',
          systemPromptAppend: '',
        }
      },
      get systemConfig() {
        return createSystemConfig('solo')
      },
    } as any
  )

  await coordinator.run(createWindow(17), {
    sessionId: 'session-request-team',
    messages: [createUserMessage('run this as team')],
    runProfile: 'expanded',
    agentExperienceMode: 'team',
    thinkingDepth: 'fast',
  })

  assert.equal(soloCalled, false)
  assert.equal(captured.teamParams?.config.thinkingDepth, 'fast')
  assert.equal(captured.teamParams?.config.provider, 'openrouter')
})

test('ChatExecutionCoordinator allows Team mode on non-OpenRouter providers', async () => {
  setTestLogger()
  const captured: { teamParams?: TeamRunParams } = {}
  const coordinator = new ChatExecutionCoordinator(
    {
      run: async () => ({} as any),
    } as any,
    {
      run: async (params: TeamRunParams) => {
        captured.teamParams = params
        return {} as any
      },
    } as any,
    new ChatMessageHelper(),
    { resolveGrantedPermissions: () => [] } as any,
    {
      get chatConfig() {
        return {
          provider: 'openai',
          model: 'gpt-5.5',
          apiKey: 'key',
          baseURL: 'https://api.openai.com/v1',
          systemPromptAppend: '',
        }
      },
      get systemConfig() {
        return createSystemConfig('solo')
      },
    } as any
  )

  await coordinator.run(createWindow(18), {
    sessionId: 'session-request-team-openai',
    messages: [createUserMessage('run this as team')],
    runProfile: 'expanded',
    agentExperienceMode: 'team',
  })

  assert.equal(captured.teamParams?.config.provider, 'openai')
  assert.equal(captured.teamParams?.config.model, 'gpt-5.5')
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
      run: async () => {
        throw new Error('team execution should not run')
      },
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
        return createSystemConfig('solo')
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
