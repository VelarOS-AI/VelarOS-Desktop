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
    } as any
  )
  const approvalRegistry = (runner as any).sessionApprovalRegistry as Map<string, Set<string>>
  approvalRegistry.set('memory-manager:session-cleanup', new Set(['office']))

  const messages: ModelMessage[] = [{ role: 'user', content: '整理这条记忆' }]
  await runner.streamSoloWorker(messages, {
    sessionId,
    windowId: 1,
    agentSurfaceId: 'memory-manager',
    execution: { executionId: 'execution-cleanup' } as any,
  } as any, {
    emitState: () => undefined,
    emitRuntime: () => undefined,
  } as any)

  assert.deepEqual(clearSessions, [sessionId])
  assert.equal(approvalRegistry.has('memory-manager:session-cleanup'), false)
})
