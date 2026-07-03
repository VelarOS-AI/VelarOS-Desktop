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

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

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
const { WorkspaceCrewRuntime } = await import('../../../main/workspace/crew/WorkspaceCrewRuntime')
const { WorkspaceRootService } = await import('../../../main/workspace/domain/Roots')

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const AgentRunnerSourcePath = resolve(RootDir, 'src/main/agent/AgentRunner.ts')
const WorkspaceCrewCoordinatorSourcePath = resolve(
  RootDir,
  'src/main/agent/WorkspaceCrewCoordinator.ts'
)
const ExecutionRuntimeSourcePath = resolve(RootDir, 'src/main/execution/Runtime.ts')
const CoreTypesSourcePath = resolve(RootDir, 'packages/core/src/types/index.ts')
const IpcChannelsSourcePath = resolve(RootDir, 'packages/ipc/src/channels.ts')
const IpcContractsSourcePath = resolve(RootDir, 'packages/ipc/src/contracts.ts')
const RendererIpcContractSourcePath = resolve(RootDir, 'packages/ipc/src/rendererIpcContract.ts')
const ChatIpcSourcePath = resolve(RootDir, 'src/main/chat/Ipc.ts')
const ChatServiceSourcePath = resolve(RootDir, 'src/main/chat/Service.ts')
const ChatExecutionCoordinatorSourcePath = resolve(RootDir, 'src/main/chat/ExecutionCoordinator.ts')
const SoloExecutionServiceSourcePath = resolve(RootDir, 'src/main/execution/Solo.ts')
const SenderSecuritySourcePath = resolve(RootDir, 'src/main/ipc/SenderSecurity.ts')
const RendererIpcSourcePath = resolve(RootDir, 'src/renderer/src/ipc/index.ts')
const DebugIpcTapSourcePath = resolve(RootDir, 'src/renderer/src/hooks/debug/debugIpcTap.ts')
const ChatDebugIpcEffectsSourcePath = resolve(
  RootDir,
  'src/renderer/src/hooks/chat/runtime/ipc/chatDebugIpcEffects.ts'
)
const ChatDebugPaneModelSourcePath = resolve(
  RootDir,
  'src/renderer/src/features/chat/hooks/useChatDebugPaneModel.ts'
)
const ChatSessionDiskIOSourcePath = resolve(
  RootDir,
  'src/renderer/src/hooks/chat/state/session/chatSessionDiskIO.ts'
)
const ChatWorkspaceCrewRecoveryEffectsSourcePath = resolve(
  RootDir,
  'src/renderer/src/hooks/chat/runtime/ipc/chatWorkspaceCrewRecoveryEffects.ts'
)
const ChatDebugPaneSurfaceSourcePath = resolve(
  RootDir,
  'src/renderer/src/features/chat/surfaces/ChatDebugPaneSurface.tsx'
)
const CrewDebugPaneSurfaceSourcePath = resolve(
  RootDir,
  'src/renderer/src/features/chat/crew-debug/CrewDebugPaneSurface.tsx'
)

test('AgentRunner registers execution deadline through TimerScope', () => {
  const source = readFileSync(AgentRunnerSourcePath, 'utf8')

  assert.match(source, /TimerScope/)
  assert.doesNotMatch(source, /\b(?:setTimeout|clearTimeout)\s*\(/)
})

test('AgentRunner loads tool session context for the flat workspace session', () => {
  const source = readFileSync(AgentRunnerSourcePath, 'utf8')

  // v5：成员即工作区，按 sessionId 直接读会话上下文快照（不再传 workspaceContextId）。
  assert.match(source, /loadSessionContextSnapshot\(\s*sessionId\s*\)/u)
  assert.doesNotMatch(source, /loadSessionContextSnapshot\(\s*sessionId,\s*loopConfig\.workspaceContextId\s*\)/u)
})

test('createExecutionRuntime clears workspace crew runtime when a system session is deleted', () => {
  const source = readFileSync(ExecutionRuntimeSourcePath, 'utf8')

  assert.match(source, /systemRuntime\.systemDomainService\.addSessionDeleteListener\(/)
  assert.match(source, /agentRunner\.clearWorkspaceCrewSession\(/)
})

test('workspace crew snapshots are exposed through chat debug IPC to the renderer model', () => {
  const channels = readFileSync(IpcChannelsSourcePath, 'utf8')
  const contracts = readFileSync(IpcContractsSourcePath, 'utf8')
  const rendererContract = readFileSync(RendererIpcContractSourcePath, 'utf8')
  const chatIpc = readFileSync(ChatIpcSourcePath, 'utf8')
  const rendererIpc = readFileSync(RendererIpcSourcePath, 'utf8')
  const chatDebugEffects = readFileSync(ChatDebugIpcEffectsSourcePath, 'utf8')
  const chatDebugModel = readFileSync(ChatDebugPaneModelSourcePath, 'utf8')
  const crewCoordinator = readFileSync(WorkspaceCrewCoordinatorSourcePath, 'utf8')

  assert.match(channels, /Chat_GetWorkspaceCrewPresenceSnapshot/u)
  assert.match(channels, /Chat_GetWorkspaceCrewDebugSnapshot/u)
  assert.match(channels, /Chat_WorkspaceCrewDebugSnapshotChanged/u)
  assert.match(contracts, /ChatWorkspaceCrewDebugSnapshotChangedEvent/u)
  assert.match(rendererContract, /onWorkspaceCrewDebugSnapshotChanged/u)
  assert.match(chatIpc, /handleGetWorkspaceCrewPresenceSnapshot/u)
  assert.match(chatIpc, /handleGetWorkspaceCrewDebugSnapshot/u)
  assert.match(rendererIpc, /getWorkspaceCrewPresenceSnapshot/u)
  assert.match(rendererIpc, /getWorkspaceCrewDebugSnapshot/u)
  assert.match(rendererIpc, /Chat_WorkspaceCrewDebugSnapshotChanged/u)
  assert.match(chatDebugEffects, /getWorkspaceCrewDebugSnapshot/u)
  assert.match(chatDebugEffects, /selectedScope:\s*selectedScope\s*\?\?\s*\{\s*kind:\s*'crew'\s*\}/u)
  assert.match(chatDebugModel, /workspaceCrewDebugSnapshot/u)
  assert.match(chatDebugModel, /selectedWorkspaceCrewDebugScope/u)
  assert.match(chatDebugModel, /selectWorkspaceCrewDebugScope/u)
  assert.match(crewCoordinator, /onDebugEvent:\s*\(event\)\s*=>\s*this\.broadcastDebugSnapshotChanged/u)
})

test('workspace crew instance stop is exposed through trusted chat debug IPC and UI actions', () => {
  const coreTypes = readFileSync(CoreTypesSourcePath, 'utf8')
  const channels = readFileSync(IpcChannelsSourcePath, 'utf8')
  const contracts = readFileSync(IpcContractsSourcePath, 'utf8')
  const rendererContract = readFileSync(RendererIpcContractSourcePath, 'utf8')
  const chatIpc = readFileSync(ChatIpcSourcePath, 'utf8')
  const chatService = readFileSync(ChatServiceSourcePath, 'utf8')
  const executionCoordinator = readFileSync(ChatExecutionCoordinatorSourcePath, 'utf8')
  const soloExecutionService = readFileSync(SoloExecutionServiceSourcePath, 'utf8')
  const senderSecurity = readFileSync(SenderSecuritySourcePath, 'utf8')
  const rendererIpc = readFileSync(RendererIpcSourcePath, 'utf8')
  const debugIpcTap = readFileSync(DebugIpcTapSourcePath, 'utf8')
  const chatDebugEffects = readFileSync(ChatDebugIpcEffectsSourcePath, 'utf8')
  const chatDebugModel = readFileSync(ChatDebugPaneModelSourcePath, 'utf8')
  const chatDebugSurface = readFileSync(ChatDebugPaneSurfaceSourcePath, 'utf8')
  const crewDebugSurface = readFileSync(CrewDebugPaneSurfaceSourcePath, 'utf8')

  assert.match(coreTypes, /interface ChatWorkspaceCrewInstanceCancelRequest/u)
  assert.match(channels, /Chat_CancelWorkspaceCrewInstance/u)
  assert.match(contracts, /ChatWorkspaceCrewInstanceCancelRequest/u)
  assert.match(rendererContract, /cancelWorkspaceCrewInstance/u)
  assert.match(chatIpc, /handleCancelWorkspaceCrewInstance/u)
  assert.match(chatService, /handleCancelWorkspaceCrewInstance/u)
  assert.match(executionCoordinator, /cancelWorkspaceCrewInstance/u)
  assert.match(soloExecutionService, /cancelWorkspaceCrewInstance/u)
  assert.match(senderSecurity, /IpcChannel\.Chat_CancelWorkspaceCrewInstance/u)
  assert.match(rendererIpc, /Chat_CancelWorkspaceCrewInstance/u)
  assert.match(debugIpcTap, /Chat_CancelWorkspaceCrewInstance/u)
  assert.match(chatDebugEffects, /cancelWorkspaceCrewInstance/u)
  assert.match(chatDebugModel, /stopWorkspaceCrewInstance/u)
  assert.match(chatDebugModel, /stoppingWorkspaceCrewInstanceIds/u)
  assert.match(chatDebugSurface, /onStopInstance/u)
  assert.match(crewDebugSurface, /data-crew-debug-stop-instance/u)
})

test('workspace crew session clear is exposed through trusted chat debug IPC and UI actions', () => {
  const coreTypes = readFileSync(CoreTypesSourcePath, 'utf8')
  const channels = readFileSync(IpcChannelsSourcePath, 'utf8')
  const contracts = readFileSync(IpcContractsSourcePath, 'utf8')
  const rendererContract = readFileSync(RendererIpcContractSourcePath, 'utf8')
  const chatIpc = readFileSync(ChatIpcSourcePath, 'utf8')
  const chatService = readFileSync(ChatServiceSourcePath, 'utf8')
  const executionCoordinator = readFileSync(ChatExecutionCoordinatorSourcePath, 'utf8')
  const soloExecutionService = readFileSync(SoloExecutionServiceSourcePath, 'utf8')
  const agentRunner = readFileSync(AgentRunnerSourcePath, 'utf8')
  const senderSecurity = readFileSync(SenderSecuritySourcePath, 'utf8')
  const rendererIpc = readFileSync(RendererIpcSourcePath, 'utf8')
  const debugIpcTap = readFileSync(DebugIpcTapSourcePath, 'utf8')
  const chatDebugEffects = readFileSync(ChatDebugIpcEffectsSourcePath, 'utf8')
  const chatDebugModel = readFileSync(ChatDebugPaneModelSourcePath, 'utf8')
  const chatDebugSurface = readFileSync(ChatDebugPaneSurfaceSourcePath, 'utf8')
  const crewDebugSurface = readFileSync(CrewDebugPaneSurfaceSourcePath, 'utf8')

  assert.match(coreTypes, /interface ChatWorkspaceCrewSessionClearRequest/u)
  assert.match(channels, /Chat_ClearWorkspaceCrewSession/u)
  assert.match(contracts, /ChatWorkspaceCrewSessionClearRequest/u)
  assert.match(rendererContract, /clearWorkspaceCrewSession/u)
  assert.match(chatIpc, /handleClearWorkspaceCrewSession/u)
  assert.match(chatService, /handleClearWorkspaceCrewSession/u)
  assert.match(executionCoordinator, /clearWorkspaceCrewSession/u)
  assert.match(soloExecutionService, /clearWorkspaceCrewSession/u)
  assert.match(agentRunner, /clearWorkspaceCrewSession/u)
  assert.match(senderSecurity, /IpcChannel\.Chat_ClearWorkspaceCrewSession/u)
  assert.match(rendererIpc, /Chat_ClearWorkspaceCrewSession/u)
  assert.match(debugIpcTap, /Chat_ClearWorkspaceCrewSession/u)
  assert.match(chatDebugEffects, /clearWorkspaceCrewSession/u)
  assert.match(chatDebugModel, /clearWorkspaceCrewSession/u)
  assert.match(chatDebugSurface, /onClearSession/u)
  assert.match(crewDebugSurface, /data-crew-debug-clear-session/u)
})

test('workspace crew envelope retry is exposed through trusted chat debug IPC and UI actions', () => {
  const coreTypes = readFileSync(CoreTypesSourcePath, 'utf8')
  const channels = readFileSync(IpcChannelsSourcePath, 'utf8')
  const contracts = readFileSync(IpcContractsSourcePath, 'utf8')
  const rendererContract = readFileSync(RendererIpcContractSourcePath, 'utf8')
  const chatIpc = readFileSync(ChatIpcSourcePath, 'utf8')
  const chatService = readFileSync(ChatServiceSourcePath, 'utf8')
  const executionCoordinator = readFileSync(ChatExecutionCoordinatorSourcePath, 'utf8')
  const soloExecutionService = readFileSync(SoloExecutionServiceSourcePath, 'utf8')
  const agentRunner = readFileSync(AgentRunnerSourcePath, 'utf8')
  const senderSecurity = readFileSync(SenderSecuritySourcePath, 'utf8')
  const rendererIpc = readFileSync(RendererIpcSourcePath, 'utf8')
  const debugIpcTap = readFileSync(DebugIpcTapSourcePath, 'utf8')
  const chatDebugEffects = readFileSync(ChatDebugIpcEffectsSourcePath, 'utf8')
  const chatDebugModel = readFileSync(ChatDebugPaneModelSourcePath, 'utf8')
  const chatDebugSurface = readFileSync(ChatDebugPaneSurfaceSourcePath, 'utf8')
  const crewDebugSurface = readFileSync(CrewDebugPaneSurfaceSourcePath, 'utf8')

  assert.match(coreTypes, /interface ChatWorkspaceCrewEnvelopeRetryRequest/u)
  assert.match(channels, /Chat_RetryWorkspaceCrewEnvelope/u)
  assert.match(contracts, /ChatWorkspaceCrewEnvelopeRetryRequest/u)
  assert.match(rendererContract, /retryWorkspaceCrewEnvelope/u)
  assert.match(chatIpc, /handleRetryWorkspaceCrewEnvelope/u)
  assert.match(chatService, /handleRetryWorkspaceCrewEnvelope/u)
  assert.match(executionCoordinator, /retryWorkspaceCrewEnvelope/u)
  assert.match(soloExecutionService, /retryWorkspaceCrewEnvelope/u)
  assert.match(agentRunner, /retryWorkspaceCrewEnvelope/u)
  assert.match(senderSecurity, /IpcChannel\.Chat_RetryWorkspaceCrewEnvelope/u)
  assert.match(rendererIpc, /Chat_RetryWorkspaceCrewEnvelope/u)
  assert.match(debugIpcTap, /Chat_RetryWorkspaceCrewEnvelope/u)
  assert.match(chatDebugEffects, /retryWorkspaceCrewEnvelope/u)
  assert.match(chatDebugModel, /retryWorkspaceCrewEnvelope/u)
  assert.match(chatDebugSurface, /onRetryEnvelope/u)
  assert.match(crewDebugSurface, /data-crew-debug-retry-envelope/u)
})

test('workspace crew restored sessions reconcile orphan lanes through main runtime state', () => {
  const coreTypes = readFileSync(CoreTypesSourcePath, 'utf8')
  const channels = readFileSync(IpcChannelsSourcePath, 'utf8')
  const contracts = readFileSync(IpcContractsSourcePath, 'utf8')
  const rendererContract = readFileSync(RendererIpcContractSourcePath, 'utf8')
  const chatIpc = readFileSync(ChatIpcSourcePath, 'utf8')
  const chatService = readFileSync(ChatServiceSourcePath, 'utf8')
  const executionCoordinator = readFileSync(ChatExecutionCoordinatorSourcePath, 'utf8')
  const soloExecutionService = readFileSync(SoloExecutionServiceSourcePath, 'utf8')
  const agentRunner = readFileSync(AgentRunnerSourcePath, 'utf8')
  const senderSecurity = readFileSync(SenderSecuritySourcePath, 'utf8')
  const rendererIpc = readFileSync(RendererIpcSourcePath, 'utf8')
  const recoveryEffects = readFileSync(ChatWorkspaceCrewRecoveryEffectsSourcePath, 'utf8')
  const diskIO = readFileSync(ChatSessionDiskIOSourcePath, 'utf8')

  assert.match(coreTypes, /interface ChatWorkspaceCrewSessionReconcileRequest/u)
  assert.match(channels, /Chat_ReconcileWorkspaceCrewSession/u)
  assert.match(contracts, /ChatWorkspaceCrewSessionReconcileRequest/u)
  assert.match(rendererContract, /reconcileWorkspaceCrewSession/u)
  assert.match(chatIpc, /handleReconcileWorkspaceCrewSession/u)
  assert.match(chatService, /handleReconcileWorkspaceCrewSession/u)
  assert.match(executionCoordinator, /reconcileWorkspaceCrewSession/u)
  assert.match(soloExecutionService, /reconcileWorkspaceCrewSession/u)
  assert.match(agentRunner, /reconcileWorkspaceCrewSession/u)
  assert.match(senderSecurity, /IpcChannel\.Chat_ReconcileWorkspaceCrewSession/u)
  assert.match(rendererIpc, /Chat_ReconcileWorkspaceCrewSession/u)
  assert.match(recoveryEffects, /reconcileSessionsWorkspaceCrewWithMain/u)
  assert.match(diskIO, /reconcileSessionsWorkspaceCrewWithMain/u)
})

test('workspace crew debug pane exposes explicit recover controls for orphan lanes', () => {
  const chatDebugEffects = readFileSync(ChatDebugIpcEffectsSourcePath, 'utf8')
  const chatDebugModel = readFileSync(ChatDebugPaneModelSourcePath, 'utf8')
  const chatDebugSurface = readFileSync(ChatDebugPaneSurfaceSourcePath, 'utf8')
  const crewDebugSurface = readFileSync(CrewDebugPaneSurfaceSourcePath, 'utf8')

  assert.match(chatDebugEffects, /reconcileWorkspaceCrewSession/u)
  assert.match(chatDebugModel, /recoverWorkspaceCrewSession/u)
  assert.match(chatDebugSurface, /onRecoverSession/u)
  assert.match(crewDebugSurface, /data-crew-debug-recover-session/u)
})

function createAgentRunnerForWorkspaceCrewTest(): {
  runner: InstanceType<typeof AgentRunner>
  workspaceRootService: InstanceType<typeof WorkspaceRootService>
} {
  const workspaceRootService = new WorkspaceRootService()
  const runner = new AgentRunner(
    {
      runtimeHelper: {},
      contextHelper: {
        buildToolContext: () => ({
          abortSignal: new AbortController().signal,
          sessionId: 'crew-session',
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
  return { runner, workspaceRootService }
}

function registerWorkspaceCrewRuntimeForTest(
  runner: InstanceType<typeof AgentRunner>,
  workspaceRootService: InstanceType<typeof WorkspaceRootService>
): InstanceType<typeof WorkspaceCrewRuntime> {
  const runtime = new WorkspaceCrewRuntime({ workspaceRootService })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'project-1',
    label: 'Project A',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/a',
    runId: 'run-a',
    runKind: 'principal',
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'project-2',
    label: 'Project B',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/b',
    runId: 'run-b',
    runKind: 'background',
  })
  const crewRuntimes = (runner as any).workspaceCrew.crewRuntimes as Map<
    string,
    InstanceType<typeof WorkspaceCrewRuntime>
  >
  crewRuntimes.set('crew-session', runtime)
  return runtime
}

test('AgentRunner exposes workspace crew presence and debug snapshots for UI projection', () => {
  const { runner, workspaceRootService } = createAgentRunnerForWorkspaceCrewTest()
  const runtime = registerWorkspaceCrewRuntimeForTest(runner, workspaceRootService)
  runtime.registry.setInstanceStatus('project-2', 'running')

  const presence = runner.getWorkspaceCrewPresenceSnapshot('crew-session')
  const debug = runner.getWorkspaceCrewDebugSnapshot('crew-session', {
    kind: 'instance',
    instanceId: 'project-2',
  })

  assert.equal(presence?.parentCrewSessionId, 'crew-session')
  assert.deepEqual(
    presence?.instances.map((instance) => ({
      instanceId: instance.instanceId,
      status: instance.status,
      runStatus: instance.runStatus,
    })),
    [
      { instanceId: 'project-1', status: 'idle', runStatus: 'idle' },
      { instanceId: 'project-2', status: 'running', runStatus: 'running' },
    ]
  )
  assert.equal(debug?.selectedScope.kind, 'instance')
  assert.deepEqual(debug?.runs.map((run) => run.runId), ['run-b'])
})

test('AgentRunner reconciles orphan workspace crew lanes as interrupted', () => {
  const { runner, workspaceRootService } = createAgentRunnerForWorkspaceCrewTest()
  const runtime = registerWorkspaceCrewRuntimeForTest(runner, workspaceRootService)
  runtime.registry.setInstanceStatus('project-1', 'blocked')
  runtime.registry.setInstanceStatus('project-2', 'running')

  const reconciled = runner.reconcileWorkspaceCrewSession(
    'crew-session',
    'Restored chat session from disk.'
  )

  assert.deepEqual(
    reconciled.map((run) => ({
      runId: run.runId,
      runStatus: run.runStatus,
    })),
    [
      { runId: 'run-a', runStatus: 'interrupted' },
      { runId: 'run-b', runStatus: 'interrupted' },
    ]
  )
  assert.equal(runtime.registry.getInstance('project-1')?.status, 'suspended')
  assert.equal(runtime.registry.getInstance('project-2')?.status, 'suspended')
})

test('AgentRunner exposes workspace crew instance cancellation and session cleanup', () => {
  const workspaceRootService = new WorkspaceRootService()
  const runner = new AgentRunner(
    {
      runtimeHelper: {},
      contextHelper: {
        buildToolContext: () => ({
          abortSignal: new AbortController().signal,
          sessionId: 'crew-session',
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
  const runtime = new WorkspaceCrewRuntime({ workspaceRootService })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'project-1',
    label: 'Project A',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/a',
    runId: 'run-a',
    runKind: 'principal',
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'project-2',
    label: 'Project B',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/b',
    runId: 'run-b',
    runKind: 'background',
  })
  const crewRuntimes = (runner as any).workspaceCrew.crewRuntimes as Map<string, InstanceType<typeof WorkspaceCrewRuntime>>
  crewRuntimes.set('crew-session', runtime)

  const instanceResults = runner.cancelWorkspaceCrewInstance(
    'crew-session',
    'project-2',
    'User stopped Project B lane.'
  )
  assert.deepEqual(instanceResults, [])
  assert.equal(runtime.registry.getInstance('project-2')?.status, 'suspended')
  assert.equal(crewRuntimes.has('crew-session'), true)

  runner.clearWorkspaceCrewSession('crew-session', 'Session deleted.')
  assert.equal(crewRuntimes.has('crew-session'), false)
  assert.equal(runtime.registry.getInstance('project-1')?.status, 'suspended')
})

test('AgentRunner clearWorkspaceCrewSession resolves pending workspace crew waiters as cancelled', async () => {
  const { runner, workspaceRootService } = createAgentRunnerForWorkspaceCrewTest()
  const runtime = new WorkspaceCrewRuntime({
    workspaceRootService,
    createEnvelopeId: () => 'env-clear-pending',
    createCorrelationId: () => 'corr-clear-pending',
    executionBridge: {
      runDelegate: async (input) => {
        await new Promise<void>(() => undefined)
        return {
          envelopeId: input.envelope.envelopeId,
          correlationId: input.envelope.correlationId,
          status: 'completed',
          summary: 'should not complete',
          artifacts: [],
        }
      },
    },
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'project-1',
    label: 'Project A',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/a',
    runId: 'run-a',
    runKind: 'principal',
  })
  runtime.registerInstance({
    parentCrewSessionId: 'crew-session',
    instanceId: 'project-2',
    label: 'Project B',
    spaceKind: WorkspaceSpaceKind.Project,
    workspaceRoot: '/repo/b',
    runId: 'run-b',
    runKind: 'background',
  })
  const crewRuntimes = (runner as any).workspaceCrew.crewRuntimes as Map<
    string,
    InstanceType<typeof WorkspaceCrewRuntime>
  >
  crewRuntimes.set('crew-session', runtime)

  const resultPromise = runtime.delegateFromInstance('project-1', {
    targetInstanceId: 'project-2',
    verb: 'delegate',
    prompt: 'Long running target work.',
    readonly: true,
    deadlineMs: 5_000,
    idempotencyKey: 'clear-pending',
    contextRefs: [],
  })
  await new Promise((resolve) => setImmediate(resolve))

  const cancelled = runner.clearWorkspaceCrewSession('crew-session', 'Session deleted.')
  const result = await resultPromise

  assert.deepEqual(
    cancelled.map((entry) => ({
      envelopeId: entry.envelopeId,
      status: entry.status,
      code: entry.error?.code,
    })),
    [{ envelopeId: 'env-clear-pending', status: 'cancelled', code: 'cancelled' }]
  )
  assert.equal(result.status, 'cancelled')
  assert.equal(crewRuntimes.has('crew-session'), false)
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
  // 浏览器是独立工作区：浏览器模式由 browserModeActive 直接驱动，不再注入 browser prompt feature。
  assert.deepEqual(executeArgs.config.promptFeatures, [])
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
