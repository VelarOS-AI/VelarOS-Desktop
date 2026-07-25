import {
  AgentHistoryHelper,
  AgentMemoryHelper,
  AgentRunner,
  AgentSkillRepository,
  BuiltinRoleProvider,
  BundledSkillProvider,
  type ChatContextRetrievalService,
  CodingContextCoordinator,
  type ContextAttentionSessionRegistry,
  ContextBuilder,
  type ExecutionEventBus,
  ExecutionService,
  FileSkillProvider,
  InMemoryKernelBackgroundJobOutputStore,
  KernelBackgroundJobManager,
  LedgerExecutionSpanScopeFactory,
  ModelRuntime,
  PrimaryAgentProfile,
  ProjectSkillProvider,
  QueryLoop,
  RunContext,
  type RunnerToolContextBuilder,
  SoloExecutionService,
  SoloStreamLoop,
  SubAgentGuidanceRelayRegistry,
  TeamModelRouter,
  TurnRunner,
  WriteLeaseCoordinator,
} from '@velaros-ai/agent-runtime'
import { ElectronBrowserRuntime } from '@velaros-ai/browser-runtime'
import { ComputerSidecarManager } from '@velaros-ai/computer-runtime'
import type {
  ChatWorkspaceCrewDebugSnapshotChangedEvent,
  ExecutionRecord,
  SystemBrowserSiteChangedEvent,
  SystemBrowserViewportChangedEvent,
  SystemWorkspaceRootsChangedEvent,
} from '@velaros-ai/core/types'
import { isScheduledTaskSessionId } from '@velaros-ai/core/types'
import type { TurnContextAppendHub } from '@velaros-ai/core/utils/TurnContextLedger'
import { KnowledgeContext } from '@velaros-ai/knowledge'
import type { ModelRuntimeComposition } from '@velaros-ai/model-runtime'
import { BrowserWindow, dialog } from 'electron'

import { IpcChannel } from '@velaros/ipc'

import { cloudSessionAccess } from '../account/CloudSessionAccess'
import { AgentRoleEngine } from '../agent/AgentRoleEngine'
import { type CodingContextSignals, ToolContextBuilder } from '../agent/context/ToolContext'
import { customAgentFileStore } from '../agent/custom-agents/CustomAgentFileStore'
import { DesktopPromptFeaturePolicy } from '../agent/PromptFeaturePolicy'
import { skillFileStore } from '../agent/skills'
import { SubAgentDispatcher } from '../agent/SubAgentDispatcher'
import { SubAgentGuidanceRelayService } from '../agent/SubAgentGuidanceRelayService'
import type {
  ExecutionRuntime,
  KnowledgeRuntime,
  MemoryRuntime,
  SystemRuntime,
  WorkspaceRuntime,
} from '../bootstrap/RuntimeTypes'
import { BrowserUserScriptService } from '../browser/BrowserUserScriptService'
import { BrowserAutoSnapshotService } from '../BrowserSnapshot'
import type { ConfigService } from '../config/Service'
import { typedIpc } from '../ipc/TypedIpc'
import { createExecutionChatConfigResolver } from '../model/ExecutionChatConfig'
import { selectBrowserWebAuthnAccount } from '../security/BrowserWebAuthnAccountSelection'
import {
  resolveTrustedRendererIpcOrigins,
  shouldAdmitRendererIpcPermission,
} from '../security/RendererIpcAdmission'
import { defaultRendererPermissionRequestGateway } from '../security/RendererPermissionRequestGateway'
import type { ActiveContextStore } from '../storage/chat/ActiveContextStore'
import type { ChatPayloadStore } from '../storage/chat/PayloadStore'
import type { ChatStateStore } from '../storage/chat/StateStore'
import { storagePathService } from '../storage/core/PathService'
import type { SystemNotificationService } from '../system/notifications/SystemNotificationService'
import {
  getToolCategoryId,
  getToolNamesForCategories,
  ToolCategoryToolNames,
} from '../tools/ToolCollections'
import type { ToolRegistry } from '../tools/ToolRegistry'
import type { ToolContext } from '../tools/ToolTypes'
import { WorkspaceCrewBrowserLeaseCoordinator } from '../workspace/crew/WorkspaceCrewBrowserLease'
import { WorkspaceCrewRuntime } from '../workspace/crew/WorkspaceCrewRuntime'
import {
  normalizeWorkspaceRelativePath,
  WorkspaceKernelExternalTouchCooldownMs,
} from '../workspace/domain/signals'

import { buildExecutionNotificationRequest } from './NotificationPresentation'
import { HostExecutionSandboxService } from './sandbox'

const KernelBackgroundJobStalledAfterMs = 120_000

/** 把浏览器站点变化广播给所有 renderer 窗口，保持侧边栏/状态栏同步。 */
function emitBrowserSiteChanged(event: SystemBrowserSiteChangedEvent): void {
  typedIpc.renderer.broadcast(IpcChannel.System_BrowserSiteChanged, event)
}

/** 把模型设置的页面 viewport 投影到固定尺寸的 renderer 浏览器外框。 */
function emitBrowserViewportChanged(event: SystemBrowserViewportChangedEvent): void {
  typedIpc.renderer.broadcast(IpcChannel.System_BrowserViewportChanged, event)
}

/** 把模型工具或主进程触发的 workspace root 变化广播给 renderer。 */
function emitWorkspaceRootsChanged(event: SystemWorkspaceRootsChangedEvent): void {
  typedIpc.renderer.broadcast(IpcChannel.System_WorkspaceRootsChanged, event)
}

/** 把 workspace crew runtime 状态变化广播给 renderer，用事件驱动刷新薄投影。 */
function emitWorkspaceCrewDebugSnapshotChanged(
  event: ChatWorkspaceCrewDebugSnapshotChangedEvent
): void {
  typedIpc.renderer.broadcast(IpcChannel.Chat_WorkspaceCrewDebugSnapshotChanged, event)
}

/**
 * 创建智能体**执行运行时**（`AgentRunner` + `ExecutionService` + `SoloExecutionService`）。
 *
 * ## 组装要点
 * - `ToolContextBuilder`：注入 `activeContextStore`、`chatPayloadStore`、`contextRetrievalService`
 * - `AgentRunner`：`SoloStreamLoop`（主聊天）+ `QueryLoop`（子 `Agent dispatch`）
 * - `ExecutionService`：`session` 互斥、`pending input`/`confirm`、`execution` 持久化
 * - `SoloExecutionService`：`Coordinator` 调用的 `solo` 入口
 *
 * ## `Chat` 主链路对象
 * | 导出字段 | 用途 |
 * |----------|------|
 * | `executionService` | `abort`/`provideInput`/`confirm`、`ManagedExecution` |
 * | `soloExecutionService` | `ChatExecutionCoordinator.run` |
 * | `contextHelper` | 工具侧读 `active context` / `payload` / `retrieval` |
 *
 * 主 `Agent` 经 `SoloStreamLoop`；子任务经 `SubAgentDispatcher` + `QueryLoop`。
 */
function createExecutionRuntime(
  workspaceRuntime: WorkspaceRuntime,
  systemRuntime: SystemRuntime,
  memoryRuntime: MemoryRuntime,
  knowledgeRuntime: KnowledgeRuntime,
  configService: ConfigService,
  toolRegistry: ToolRegistry,
  activeContextStore: ActiveContextStore,
  chatPayloadStore: ChatPayloadStore,
  contextRetrievalService: ChatContextRetrievalService,
  chatStateStore: ChatStateStore,
  contextAttentionSessions: ContextAttentionSessionRegistry,
  turnContextAppendHub: TurnContextAppendHub,
  modelRuntime: ModelRuntimeComposition,
  systemNotificationService?: Pick<SystemNotificationService, 'send'>
): ExecutionRuntime {
  const contextBuilder = new ContextBuilder()
  const skillRepository = new AgentSkillRepository([
    new BuiltinRoleProvider(),
    new BundledSkillProvider(skillFileStore),
    new FileSkillProvider(skillFileStore),
    // 项目级技能（.velaros/skills，随仓库走）注册在全局文件技能之后：同 id 时项目覆盖全局。
    new ProjectSkillProvider(() =>
      workspaceRuntime.workspaceRootService.listRoots().map((entry) => entry.path)
    ),
  ])
  const contextHelper = new ToolContextBuilder(
    toolRegistry,
    activeContextStore,
    chatPayloadStore,
    contextRetrievalService,
    skillRepository
  )
  // 通知服务单一注入点：随参数进来就地 attach，装配方不再额外调用 setter（收掉双注入）。
  if (systemNotificationService) {
    contextHelper.attachSystemNotificationService(systemNotificationService)
  }
  const memoryHelper = new AgentMemoryHelper()
  const knowledgeHelper = new KnowledgeContext()
  const codingContextCoordinator = new CodingContextCoordinator(
    memoryHelper,
    knowledgeRuntime.knowledgeDomainService,
    workspaceRuntime.workspaceDomainService
  )
  const historyHelper = new AgentHistoryHelper()
  // Model is an injected capability owned by the product composition root.
  // Agent Runtime no longer imports or discovers a concrete provider registry.
  const runtimeHelper = new ModelRuntime(modelRuntime.agentModelRuntime)
  const turnHelper = new TurnRunner(toolRegistry, contextAttentionSessions)
  const roleEngine = new AgentRoleEngine(skillRepository)
  const primaryAgentProfile = new PrimaryAgentProfile(skillRepository, { getToolCategoryId })
  // Desktop composition owns one Computer singleton. Agent tool contexts and
  // the injected Kernel capability both receive this same runtime instance.
  const computerRuntime = new ComputerSidecarManager()
  const browserRuntime = new ElectronBrowserRuntime(undefined, turnContextAppendHub)
  const rendererIpcTrustedOrigins = resolveTrustedRendererIpcOrigins()
  const browserAutoSnapshotService = new BrowserAutoSnapshotService(
    workspaceRuntime.workspaceRootService,
    browserRuntime
  )
  const browserUserScriptService = new BrowserUserScriptService(
    workspaceRuntime.workspaceRootService,
    browserRuntime
  )
  workspaceRuntime.workspaceRootService.addWorkspaceRootsListener((event) => {
    const liveSessionIds = new Set(workspaceRuntime.workspaceRootService.listSessionIds())
    for (const sessionId of event.sessionIds) {
      if (!liveSessionIds.has(sessionId)) continue

      emitWorkspaceRootsChanged({
        sessionId,
        overview: systemRuntime.systemDomainService.getOverview(sessionId),
      })
    }
  })
  browserRuntime.setOptions({
    onSessionSiteChange: (sessionId, url, navigationHistory) => {
      workspaceRuntime.workspaceRootService.enterBrowserSiteContext(sessionId, url)
      emitBrowserSiteChanged({
        sessionId,
        overview: systemRuntime.systemDomainService.getOverview(sessionId),
        navigationHistory,
      })
    },
    onSessionPageReady: (sessionId, url) => {
      browserAutoSnapshotService.schedule(sessionId, url)
      void browserUserScriptService.injectMatchingScripts(sessionId, url)
    },
    onSessionViewportChange: (sessionId, viewport) => {
      emitBrowserViewportChanged({ sessionId, viewport, changedAt: Date.now() })
    },
    onSessionClosed: (sessionId) => {
      browserAutoSnapshotService.clearSession(sessionId)
      workspaceRuntime.workspaceRootService.clearBrowserSiteContext(sessionId)
      emitBrowserSiteChanged({
        sessionId,
        overview: systemRuntime.systemDomainService.getOverview(sessionId),
      })
    },
    resolveUnmanagedPermissionRequest: (input) =>
      shouldAdmitRendererIpcPermission(input, {
        trustedOrigins: rendererIpcTrustedOrigins,
      }),
    registerPermissionRequestHandler: (electronSession, handler) => {
      defaultRendererPermissionRequestGateway.install(electronSession)
      return defaultRendererPermissionRequestGateway.setBrowserPermissionRequestHandler(handler)
    },
    selectWebAuthnAccount: (request) =>
      selectBrowserWebAuthnAccount(request, async (options) => {
        const parent = BrowserWindow.getFocusedWindow()
        return parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options)
      }),
  })
  const runContextHelper = new RunContext(
    contextBuilder,
    contextHelper,
    memoryHelper,
    knowledgeHelper,
    workspaceRuntime.workspaceAgentSignals,
    DesktopPromptFeaturePolicy,
    () =>
      customAgentFileStore.listDescriptors().map((descriptor) => ({
        id: descriptor.id,
        description: descriptor.description,
        base: descriptor.base,
      }))
  )
  const modelRouter = new TeamModelRouter()
  const writeLeaseCoordinator = new WriteLeaseCoordinator()
  const guidanceRelayRegistry = new SubAgentGuidanceRelayRegistry()
  const guidanceRelayService = new SubAgentGuidanceRelayService(
    configService,
    modelRuntime.agentModelResolver
  )
  const executionChatConfigResolver = createExecutionChatConfigResolver(
    modelRuntime.modelAdapterRegistry
  )
  const backgroundJobManager = new KernelBackgroundJobManager({
    stalledAfterMs: KernelBackgroundJobStalledAfterMs,
    outputStore: new InMemoryKernelBackgroundJobOutputStore(),
    turnContextAppendHub,
    onTerminal: (job) => {
      if (!systemNotificationService) return
      systemNotificationService.send({
        source: 'background-execution',
        title:
          job.status === 'completed'
            ? 'Background task completed'
            : 'Background task needs attention',
        body: buildBackgroundJobNotificationBody(job),
        urgency: job.status === 'completed' ? 'normal' : 'attention',
      })
    },
  })
  const subAgentDispatcher = new SubAgentDispatcher(
    modelRouter,
    writeLeaseCoordinator,
    configService,
    guidanceRelayRegistry,
    workspaceRuntime.workspaceCollaborationCoordinator,
    backgroundJobManager,
    customAgentFileStore
  )
  // 执行观测旁账本工厂（D6 端口纪律）：与会话账本并列的执行账本，数据根下 storage/chat/execution-spans/
  // 平行分区，每会话一文件 append-only。注入主 Agent SoloStreamLoop → 产 run/turn/model/tool span；
  // 缺省不注入时全链 no-op。观测发射纯旁路，失败经 scope 内部隔离不影响执行主路。
  const executionSpanScopeFactory = new LedgerExecutionSpanScopeFactory({
    resolveLedgerPath: (sessionId) => storagePathService.getExecutionSpanLedgerPath(sessionId),
    // D3：prompt 审计侧信道与 span 账本平行分区（<sessionId>.prompts.jsonl，系统提示词全文之家）。
    resolvePromptAuditPath: (sessionId) => storagePathService.getPromptAuditLedgerPath(sessionId),
  })
  // D4：注意力 outcome 回学旁路镜像成 memory span（只写不读，落同一会话执行账本；LRU 运行时机制零动）。
  // 失败隔离在 factory 内部；registry 侧的 record 也吞异常，绝不伤回学热路径。
  contextAttentionSessions.setOutcomeMirror({
    recordAttentionOutcomeMirror: (sessionId, input) =>
      executionSpanScopeFactory.recordAttentionOutcomeMirror(sessionId, input),
  })
  // 工具上下文构建器适配到运行器端口：运行器只经窄端口装配，宿主域服务（system/workspace 等）对
  // 运行器不透明。此薄适配层把端口入参（Desktop BuildToolContextArgs 的超集）单向收窄回具体入参，
  // 令运行器无需把 Desktop 具体服务类型拖进内核契约（glue 层允许单次 as 桥接）。
  const runnerContextHelper: RunnerToolContextBuilder<ToolContext> = {
    buildToolContext: (args) =>
      contextHelper.buildToolContext(args as Parameters<ToolContextBuilder['buildToolContext']>[0]),
  }
  // K2 拆仓现形(2026-07-24):@velaros-ai/agent-runtime 改经 dist d.ts 消费后,此处泛型推断
  // 会退化坍缩到约束默认 RunnerToolContext(src 直连时代推断为 ToolContext),连带
  // subAgentDispatcher/bindAgentRunner 两处误报不兼容。显式钉死 TToolContext=ToolContext
  // (即 src 时代的推断结果),类型语义与行为零变。
  const agentRunner = new AgentRunner<ToolContext>(
    {
      runtimeHelper,
      contextHelper: runnerContextHelper,
      codingContextCoordinator,
      primaryAgentStreamLoop: new SoloStreamLoop<ToolContext, ExecutionEventBus>(
        runtimeHelper,
        turnHelper,
        historyHelper,
        runContextHelper,
        toolRegistry,
        executionSpanScopeFactory
      ),
      queryLoop: new QueryLoop<ToolContext, ExecutionEventBus, CodingContextSignals>(
        runtimeHelper,
        turnHelper,
        historyHelper,
        runContextHelper,
        roleEngine,
        toolRegistry,
        getToolNamesForCategories,
        // 观测（#37 阶段 C 片 2）：子 Agent 委派产独立顶层 run span，落父会话同一执行 span 账本。
        executionSpanScopeFactory
      ),
      primaryAgentProfile,
      subAgentDispatcher,
    },
    {
      memoryDomainService: memoryRuntime.memoryDomainService,
      knowledgeDomainService: knowledgeRuntime.knowledgeDomainService,
      systemDomainService: systemRuntime.systemDomainService,
      workspaceRootService: workspaceRuntime.workspaceRootService,
      workspaceDomainService: workspaceRuntime.workspaceDomainService,
      workspaceKernelRegistry: workspaceRuntime.workspaceKernelRegistry,
      workspaceSandboxService: workspaceRuntime.workspaceSandboxService,
      workspaceWritebackCoordinator: workspaceRuntime.workspaceWritebackCoordinator,
    },
    {
      browserRuntime,
      computerRuntime,
      configService,
      toolRegistry,
      chatStateStore,
      hostSandboxService: new HostExecutionSandboxService(),
      // 桌面编码会话策略束（原 Desktop CodingSessionTracker 子类硬编码值，改为宿主注入基类追踪器）。
      codingSessionPolicy: {
        promptFeaturePolicy: DesktopPromptFeaturePolicy,
        toolCategoryToolNames: ToolCategoryToolNames,
        workspaceKernelExternalTouchCooldownMs: WorkspaceKernelExternalTouchCooldownMs,
        normalizeWorkspaceRelativePath,
      },
      // Crew 运行时与浏览器租约工厂：本体留 Desktop workspace/crew，运行器只经端口装配。
      createWorkspaceCrewRuntime: (options) =>
        new WorkspaceCrewRuntime({
          workspaceRootService: workspaceRuntime.workspaceRootService,
          onDebugEvent: options.onDebugEvent,
        }),
      createWorkspaceCrewBrowserLeaseCoordinator: (options) =>
        new WorkspaceCrewBrowserLeaseCoordinator(options),
      onWorkspaceCrewDebugSnapshotChanged: emitWorkspaceCrewDebugSnapshotChanged,
    }
  )
  subAgentDispatcher.bindAgentRunner(agentRunner)
  const removeCrewSessionDeleteListener =
    systemRuntime.systemDomainService.addSessionDeleteListener((sessionId) => {
      agentRunner.clearWorkspaceCrewSession(sessionId, 'Workspace session deleted.')
    })

  const executionService = new ExecutionService(
    workspaceRuntime.workspaceRootService,
    workspaceRuntime.workspaceAgentSignals,
    {
      authGate: cloudSessionAccess,
      executionRecordsPath: storagePathService,
      guidanceRelayRegistry,
      guidanceRelayService,
      workspaceCollaborationCoordinator: workspaceRuntime.workspaceCollaborationCoordinator,
      notifyTerminalExecution: (execution) => {
        notifyExecutionFinished(systemNotificationService, execution)
      },
    }
  )
  const soloExecutionService = new SoloExecutionService(executionService, agentRunner)

  return {
    executionService,
    soloExecutionService,
    subAgentDispatcher,
    writeLeaseCoordinator,
    contextHelper,
    runContextHelper,
    codingContextCoordinator,
    runtimeHelper,
    agentModelResolver: modelRuntime.agentModelResolver,
    resolveExecutionChatConfig: executionChatConfigResolver,
    primaryAgentProfile,
    computerRuntime,
    browserRuntime,
    backgroundJobManager,
    dispose: () => {
      removeCrewSessionDeleteListener()
      workspaceRuntime.workspaceAgentSignals.dispose()
      browserAutoSnapshotService.dispose()
      computerRuntime.dispose()
      browserRuntime.dispose()
      // 排空并关闭执行观测账本句柄（best-effort；每条 span 已 fsync 落盘，未关也不丢数据）。
      void executionSpanScopeFactory.close()
    },
  }
}

function buildBackgroundJobNotificationBody(job: {
  label: string
  result?: string
  error?: string
}): string {
  const detail = job.result?.trim() || job.error?.trim()
  if (!detail) return job.label
  return `${job.label}: ${detail}`
}

function notifyExecutionFinished(
  systemNotificationService: LooseOptional<Pick<SystemNotificationService, 'send'>>,
  execution: ExecutionRecord
): void {
  if (!systemNotificationService) return
  if (isScheduledTaskSessionId(execution.sourceSessionId)) return

  systemNotificationService.send(buildExecutionNotificationRequest(execution))
}

export { createExecutionRuntime }
