/**
 * @test-meta
 * title: 智能体会话清理
 * summary: 主进程 · 智能体：验证主智能体执行结束会清理循环会话缓存，并用空审批集合覆盖旧授权。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  }),
})

const { AgentRunner } = await import('../../../main/agent/AgentRunner')
const { AgentSurfaceRegistry } = await import('../../../main/agent/AgentSurfaceProfile')
const { WorkspaceRootService } = await import('../../../main/workspace/domain/Roots')

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const AgentRunnerSourcePath = resolve(RootDir, 'src/main/agent/AgentRunner.ts')

test('AgentRunner registers execution deadline through TimerScope', () => {
  const source = readFileSync(AgentRunnerSourcePath, 'utf8')

  assert.match(source, /TimerScope/)
  assert.doesNotMatch(source, /\b(?:setTimeout|clearTimeout)\s*\(/)
})

test('AgentRunner clears loop session cache and deletes stale approval registry entries after primary execution', async () => {
  const sessionId = 'session-cleanup'
  const clearSessions: string[] = []
  const workspaceRootService = new WorkspaceRootService()
  const runner = new AgentRunner(
    {
      runtimeHelper: {},
      contextHelper: {
        buildToolContext: (args: any) => ({
          abortSignal: args.abortController.signal,
          sessionId: args.config.sessionId,
          codingSession: args.codingSession,
          hasWorkspaceRoot: () => false,
          isBrowserModeActive: () => false,
          listTools: () => [],
          listToolCategories: () => [],
          getEnabledToolCategories: () => [],
          getCurrentVisibleToolNames: () => [],
          setCurrentVisibleToolNames: () => undefined,
          getCurrentVisibleToolSurfaceProfile: () => null,
          setCurrentVisibleToolSurfaceProfiles: () => undefined,
          query: async () => '',
        }),
      },
      codingContextCoordinator: {
        collectSignals: async () => null,
      },
      primaryAgentStreamLoop: {
        execute: async () => ({ status: 'completed' }),
        clearSession: (clearedSessionId: string) => {
          clearSessions.push(clearedSessionId)
        },
      },
      queryLoop: { execute: async () => '' },
      primaryAgentProfile: {
        resolve: () => ({
          id: 'solo-agent',
          label: 'Solo',
          description: '',
          nextAllowedRoles: [],
          allowedTools: [],
          enabledToolCategories: [],
        }),
      },
      subAgentDispatcher: {
        dispatch: async () => '',
        clearExecution: () => undefined,
      },
    } as any,
    {
      memoryDomainService: {},
      knowledgeDomainService: {},
      devWorkbenchDomainService: {},
      systemDomainService: {},
      workspaceRootService,
      workspaceDomainService: {},
      workspaceKernelRegistry: {},
      workspaceSandboxService: {
        createSandbox: async () => {
          throw new Error('workspace sandbox should not be created')
        },
        cleanupSandbox: async () => undefined,
      },
      workspaceWritebackCoordinator: {
        writeBack: async () => ({ status: 'applied', changedPaths: [], conflicts: [] }),
      },
    } as any,
    {
      browserRuntime: {},
      configService: {
        systemConfig: {
          thinkingDepth: 'balanced',
          disabledToolNames: [],
        },
        chatConfig: {},
      },
      toolRegistry: { names: [] },
      chatStateStore: {
        loadSessionContextSnapshot: async () => ({
          contextView: null,
          evidenceLedger: [],
        }),
      },
    } as any
  )
  const approvalRegistry = (runner as any).sessionApprovalRegistry as Map<string, Set<string>>
  const approvalRegistryKey = 'memory-manager:session-cleanup:branch:unknown:head'
  approvalRegistry.set(approvalRegistryKey, new Set(['office']))

  const messages: ModelMessage[] = [{ role: 'user', content: '整理这条记忆' }]
  await runner.streamSoloWorker(
    messages,
    {
      sessionId,
      windowId: 1,
      agentSurfaceId: 'memory-manager',
      execution: { executionId: 'execution-cleanup' } as any,
    } as any,
    {
      emitState: () => undefined,
      emitRuntime: () => undefined,
    } as any
  )

  assert.deepEqual(clearSessions, [sessionId])
  assert.equal(approvalRegistry.has(approvalRegistryKey), false)
})

test('AgentRunner consumes the pre-resolved surface profile before entering the loop', async () => {
  const sessionId = 'session-resolved-surface'
  const workspaceRootService = new WorkspaceRootService()
  let executeArgs: any = null
  const runner = new AgentRunner(
    {
      runtimeHelper: {},
      contextHelper: {
        buildToolContext: (args: any) => ({
          abortSignal: args.abortController.signal,
          sessionId: args.config.sessionId,
          codingSession: args.codingSession,
          hasWorkspaceRoot: () => false,
          isBrowserModeActive: () => false,
          listTools: () => [],
          listToolCategories: () => [],
          getEnabledToolCategories: () => [],
          getCurrentVisibleToolNames: () => [],
          setCurrentVisibleToolNames: () => undefined,
          getCurrentVisibleToolSurfaceProfile: () => null,
          setCurrentVisibleToolSurfaceProfiles: () => undefined,
          query: async () => '',
        }),
      },
      codingContextCoordinator: {
        collectSignals: async () => null,
      },
      primaryAgentStreamLoop: {
        execute: async (args: any) => {
          executeArgs = args
          return { status: 'completed' }
        },
        clearSession: () => undefined,
      },
      queryLoop: { execute: async () => '' },
      primaryAgentProfile: {
        resolve: () => ({
          id: 'solo-agent',
          label: 'Solo',
          description: '',
          nextAllowedRoles: [],
          allowedTools: [],
          enabledToolCategories: [],
        }),
      },
      subAgentDispatcher: {
        dispatch: async () => '',
        clearExecution: () => undefined,
      },
    } as any,
    {
      memoryDomainService: {},
      knowledgeDomainService: {},
      devWorkbenchDomainService: {},
      systemDomainService: {},
      workspaceRootService,
      workspaceDomainService: {},
      workspaceKernelRegistry: {},
      workspaceSandboxService: {
        createSandbox: async () => {
          throw new Error('workspace sandbox should not be created')
        },
        cleanupSandbox: async () => undefined,
      },
      workspaceWritebackCoordinator: {
        writeBack: async () => ({ status: 'applied', changedPaths: [], conflicts: [] }),
      },
    } as any,
    {
      browserRuntime: {},
      configService: {
        systemConfig: {
          thinkingDepth: 'balanced',
          disabledToolNames: [],
        },
        chatConfig: {},
      },
      toolRegistry: { names: [] },
      chatStateStore: {
        loadSessionContextSnapshot: async () => ({
          contextView: null,
          evidenceLedger: [],
        }),
      },
    } as any
  )

  const messages: ModelMessage[] = [{ role: 'user', content: 'hello' }]
  await runner.streamSoloWorker(
    messages,
    {
      sessionId,
      windowId: 1,
      agentSurfaceId: 'memory-manager',
      developerContext: 'memory-manager',
      surfaceProfile: AgentSurfaceRegistry.resolve({ agentSurfaceId: 'chat' }),
      execution: { executionId: 'execution-resolved-surface' } as any,
    } as any,
    {
      emitState: () => undefined,
      emitRuntime: () => undefined,
    } as any
  )

  assert.ok(executeArgs)
  assert.equal(executeArgs.config.agentSurfaceId, 'chat')
  assert.equal('surfaceProfile' in executeArgs.config, false)
})

test('AgentRunner passes runtime browser prompt feature into SoloLoop config', async () => {
  const sessionId = 'session-runtime-features'
  const workspaceRootService = new WorkspaceRootService()
  workspaceRootService.enterBrowserSiteContext(sessionId, 'https://example.test/app')
  let executeArgs: any = null
  const runner = new AgentRunner(
    {
      runtimeHelper: {},
      contextHelper: {
        buildToolContext: (args: any) => ({
          abortSignal: args.abortController.signal,
          sessionId: args.config.sessionId,
          codingSession: args.codingSession,
          hasWorkspaceRoot: () => false,
          isBrowserModeActive: () => true,
          listTools: () => [],
          listToolCategories: () => [],
          getEnabledToolCategories: () => [],
          getCurrentVisibleToolNames: () => [],
          setCurrentVisibleToolNames: () => undefined,
          getCurrentVisibleToolSurfaceProfile: () => null,
          setCurrentVisibleToolSurfaceProfiles: () => undefined,
          query: async () => '',
        }),
      },
      codingContextCoordinator: {
        collectSignals: async () => {
          throw new Error('browser mode should not collect coding signals')
        },
      },
      primaryAgentStreamLoop: {
        execute: async (args: any) => {
          executeArgs = args
          return { status: 'completed' }
        },
        clearSession: () => undefined,
      },
      queryLoop: { execute: async () => '' },
      primaryAgentProfile: {
        resolve: () => ({
          id: 'solo-agent',
          label: 'Solo',
          description: '',
          nextAllowedRoles: [],
          allowedTools: [],
          enabledToolCategories: [],
        }),
      },
      subAgentDispatcher: {
        dispatch: async () => '',
        clearExecution: () => undefined,
      },
    } as any,
    {
      memoryDomainService: {},
      knowledgeDomainService: {},
      devWorkbenchDomainService: {},
      systemDomainService: {},
      workspaceRootService,
      workspaceDomainService: {},
      workspaceKernelRegistry: {},
      workspaceSandboxService: {
        createSandbox: async () => {
          throw new Error('workspace sandbox should not be created')
        },
        cleanupSandbox: async () => undefined,
      },
      workspaceWritebackCoordinator: {
        writeBack: async () => ({ status: 'applied', changedPaths: [], conflicts: [] }),
      },
    } as any,
    {
      browserRuntime: {},
      configService: {
        systemConfig: {
          thinkingDepth: 'balanced',
          disabledToolNames: [],
        },
        chatConfig: {},
      },
      toolRegistry: { names: [] },
      chatStateStore: {
        loadSessionContextSnapshot: async () => ({
          contextView: null,
          evidenceLedger: [],
        }),
      },
    } as any
  )

  const messages: ModelMessage[] = [{ role: 'user', content: '操作当前网页' }]
  await runner.streamSoloWorker(
    messages,
    {
      sessionId,
      windowId: 1,
      promptFeatures: [],
      execution: { executionId: 'execution-runtime-features' } as any,
    } as any,
    {
      emitState: () => undefined,
      emitRuntime: () => undefined,
    } as any
  )

  assert.ok(executeArgs)
  assert.deepEqual(executeArgs.config.promptFeatures, ['browser'])
  assert.equal(executeArgs.refreshCodingSignals, undefined)
})

test('AgentRunner passes coding signal refresher into SoloLoop for project executions', async () => {
  const sessionId = 'session-coding-signal-refresh'
  const workspaceRootService = new WorkspaceRootService()
  workspaceRootService.addRoot(sessionId, '/repo/project')
  const collectedHistories: ModelMessage[][] = []
  let executeArgs: any = null
  const runner = new AgentRunner(
    {
      runtimeHelper: {},
      contextHelper: {
        buildToolContext: (args: any) => ({
          abortSignal: args.abortController.signal,
          sessionId: args.config.sessionId,
          codingSession: args.codingSession,
          hasWorkspaceRoot: () => true,
          isBrowserModeActive: () => false,
          listTools: () => [],
          listToolCategories: () => [],
          getEnabledToolCategories: () => [],
          getCurrentVisibleToolNames: () => [],
          setCurrentVisibleToolNames: () => undefined,
          getCurrentVisibleToolSurfaceProfile: () => null,
          setCurrentVisibleToolSurfaceProfiles: () => undefined,
          query: async () => '',
        }),
      },
      codingContextCoordinator: {
        collectSignals: async (history: ModelMessage[]) => {
          collectedHistories.push([...history])
          return { marker: collectedHistories.length } as any
        },
      },
      primaryAgentStreamLoop: {
        execute: async (args: any) => {
          executeArgs = args
          assert.equal(typeof args.refreshCodingSignals, 'function')
          await args.refreshCodingSignals([
            ...args.history,
            { role: 'assistant', content: 'intermediate result' },
          ])
          return { status: 'completed' }
        },
        clearSession: () => undefined,
      },
      queryLoop: { execute: async () => '' },
      primaryAgentProfile: {
        resolve: () => ({
          id: 'solo-agent',
          label: 'Solo',
          description: '',
          nextAllowedRoles: [],
          allowedTools: [],
          enabledToolCategories: [],
        }),
      },
      subAgentDispatcher: {
        dispatch: async () => '',
        clearExecution: () => undefined,
      },
    } as any,
    {
      memoryDomainService: {},
      knowledgeDomainService: {},
      devWorkbenchDomainService: {},
      systemDomainService: {},
      workspaceRootService,
      workspaceDomainService: {},
      workspaceKernelRegistry: {},
      workspaceSandboxService: {
        createSandbox: async () => {
          throw new Error('workspace sandbox should not be created')
        },
        cleanupSandbox: async () => undefined,
      },
      workspaceWritebackCoordinator: {
        writeBack: async () => ({ status: 'applied', changedPaths: [], conflicts: [] }),
      },
    } as any,
    {
      browserRuntime: {},
      configService: {
        systemConfig: {
          thinkingDepth: 'balanced',
          disabledToolNames: [],
        },
        chatConfig: {},
      },
      toolRegistry: { names: [] },
      chatStateStore: {
        loadSessionContextSnapshot: async () => ({
          contextView: null,
          evidenceLedger: [],
        }),
      },
    } as any
  )

  const messages: ModelMessage[] = [{ role: 'user', content: '修改项目代码' }]
  await runner.streamSoloWorker(
    messages,
    {
      sessionId,
      windowId: 1,
      execution: { executionId: 'execution-coding-signal-refresh' } as any,
    } as any,
    {
      emitState: () => undefined,
      emitRuntime: () => undefined,
    } as any
  )

  assert.ok(executeArgs)
  assert.equal(collectedHistories.length, 2)
  assert.equal(collectedHistories[0]?.length, 1)
  assert.equal(collectedHistories[1]?.length, 2)
})
