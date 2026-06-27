import { randomUUID } from 'node:crypto'

import type { ModelMessage } from 'ai'

import {
  type AgentRunRecord,
  type CodingContextCoordinator,
  createOrchestratorRuntimeState,
  type CrewDebugSnapshot,
  extractLatestUserTextFromMessages,
  parseSubAgentToolResult,
  type QueryLoop,
  type SoloProfile,
  type SoloStreamLoop,
  type WorkspaceCrewDebugScope,
  type WorkspaceCrewPresenceSnapshot,
  type WorkspaceEnvelopeResult,
  WorkspaceEnvelopeStatus,
} from '@velaros/agent-runtime'
import { ComputerSidecarManager } from '@velaros/computer-runtime'
import { normalizePromptFeatures } from '@velaros/core/constants/promptFeatures'
import {
  DefaultExecutionWallClockDeadlineMs,
  GoalExecutionWallClockDeadlineMs,
} from '@velaros/core/constants/subAgent'
import {
  isProjectWorkspaceRootSource,
  WorkspaceSpaceKind,
} from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import type {
  BrowserSiteContext,
  ChatPromptFeatureId,
  ChatWorkspaceCrewDebugSnapshotChangedEvent,
} from '@velaros/core/types'
import type { ToolCategoryId } from '@velaros/core/types'
import { ChatRuntimeEvents } from '@velaros/core/types'
import { normalizeSessionLineageId } from '@velaros/core/utils/sessionLineage'
import { TimerScope } from '@velaros/core/utils/TimerScope'
import type { KnowledgeDomain, MemoryDomain } from '@velaros/memory'

import type { ConfigService } from '../config/Service'
import type { DevWorkbenchDomainService } from '../execution/devWorkbench/Domain'
import type { ExecutionEventBus } from '../execution/Events'
import { type HostExecutionSandbox, HostExecutionSandboxService } from '../execution/sandbox'
import type { ChatStateStore } from '../storage/chat/StateStore'
import type { SystemDomainService } from '../system/domain/Service'
import type { ToolRegistry } from '../tools/ToolRegistry'
import type {
  AgentConfig,
  SubAgentOptions,
  ToolBrowserRuntimeApi,
  ToolContext,
  ToolHostSandboxApi,
  ToolWorkspaceSandboxApi,
} from '../tools/ToolTypes'
import { WorkspaceCrewBrowserLeaseCoordinator } from '../workspace/crew/WorkspaceCrewBrowserLease'
import type { WorkspaceCrewDelegateExecutionInput } from '../workspace/crew/WorkspaceCrewExecutionBridge'
import { WorkspaceCrewRuntime } from '../workspace/crew/WorkspaceCrewRuntime'
import type {
  WorkspaceDomainService,
  WorkspaceKernelRegistry,
  WorkspaceRootService,
} from '../workspace/domain'
import type {
  WorkspaceSandbox,
  WorkspaceSandboxService,
  WorkspaceWritebackCoordinator,
  WorkspaceWritebackInput,
} from '../workspace/sandbox'

import type { WorkspaceCrewBrowserLeaseToolGate } from './context/BrowserTools'
import { type ToolContextBuilder } from './context/ToolContext'
import type {
  AgentRunnerComponents,
  AgentRunnerDomainServices,
  AgentRunnerInfrastructure,
} from './AgentRunnerTypes'
import {
  activateToolCategoriesForTurnIntent,
  type AgentSurfaceProfile,
  AgentSurfaceRegistry,
} from './AgentSurfaceProfile'
import { CodingSessionTracker } from './CodingSessionTracker'
import { type ModelRuntime } from './ModelRuntime'
import { resolveSubAgentExecutionKey, type SubAgentDispatcher } from './SubAgentDispatcher'

interface AgentRunnerConfig extends AgentConfig {
  /** Coordinator 预解析出的单次执行 surface，进入 loop 前会被消费并移出通用 AgentConfig。 */
  surfaceProfile?: AgentSurfaceProfile
  /** 每轮开头排空已完成后台任务/子 agent 备注（返回合并文案或 null），由循环注入历史。 */
  drainCompletedBackgroundNote?: () => Nullable<string>
  /** 隐式等待：收尾前若仍有后台子 agent 在跑则阻塞等待（返回 true），不让对话结束。 */
  awaitPendingBackgroundJobs?: () => Promise<boolean>
  /** 读取当前 renderer session 拥有的内核后台 job 输出。 */
  readBackgroundJobOutput?: ToolContext['readBackgroundJobOutput']
  /** 等待当前 renderer session 拥有的内核后台 job。 */
  waitBackgroundJobs?: ToolContext['waitBackgroundJobs']
  /** 取消当前 renderer session 拥有的内核后台 job。 */
  cancelBackgroundJob?: ToolContext['cancelBackgroundJob']
}

interface StreamSoloWorkerOptions {
  consumeGuidance?: () => Nullable<ModelMessage>
}

interface WorkspaceCrewTurnRuntime {
  runtime: WorkspaceCrewRuntime
  sourceInstanceId: string
}

interface WorkspaceCrewBridgeArgs {
  abortController: AbortController
  config: AgentRunnerConfig
  dispatchConfig: AgentConfig
  disabledToolNames: string[]
  events: ExecutionEventBus
  hostSandbox: ToolHostSandboxApi
  resolution: ReturnType<SoloProfile['resolve']>
  thinkingDepth: ConfigService['systemConfig']['thinkingDepth']
}

/**
 * 主进程侧的智能体宿主装配入口。
 *
 * 把运行时循环、工具注册表与桌面域服务组装成执行层和通信层可调用的门面；
 * 轮次推进、工具编排与历史写回由智能体运行时实现。
 *
 * 概念调用链：
 *   聊天服务与执行服务：通信、执行记录与生命周期
 *       ↓
 *   智能体宿主：持有依赖并转发到运行时循环
 *       ↓
 *   智能体运行时：负责模型轮次和流式执行
 */
class AgentRunner {
  /**
   * 跨模型轮次的会话级工具类别授权注册表。
   * key: sessionId，value: 用户已批准的工具类别集合。
   * 每次主 Agent 执行开始时注入到 CodingSessionTracker，结束后保存最新状态。
   * AgentRunner 实例与聊天服务同生命周期，重启应用后自动清除（不持久化）。
   */
  private readonly sessionApprovalRegistry = new Map<string, Set<ToolCategoryId>>()
  private readonly preservedWorkspaceSandboxes = new Map<string, WorkspaceSandbox>()
  /** session 级长生命周期 Crew Runtime，按 parentCrewSessionId 复用，跨 turn 存活。 */
  private readonly crewRuntimes = new Map<string, WorkspaceCrewRuntime>()
  /** session 级 Crew browser 资源仲裁器，保护前台 WebView 和后台 CloakBrowser 池。 */
  private readonly crewBrowserLeaseCoordinators = new Map<
    string,
    WorkspaceCrewBrowserLeaseCoordinator
  >()
  private readonly log = Log.tag('AgentRunner')

  // ─── 聚合依赖（展开保存，保持原有访问模式） ──────────────────────────────────
  /** 处理 maxSteps、模型配置等运行时参数。 */
  private readonly runtimeHelper: ModelRuntime
  /** 根据领域服务、权限和角色状态生成工具上下文。 */
  private readonly contextHelper: ToolContextBuilder
  /** 从消息里收集编码上下文信号，供子智能体 query 模式使用。 */
  private readonly codingContextCoordinator: CodingContextCoordinator
  /** 主 Agent 的流式大模型 + 工具循环。 */
  private readonly primaryAgentStreamLoop: SoloStreamLoop<ToolContext, ExecutionEventBus>
  /** 子 Agent 的非流式 query 循环。 */
  private readonly queryLoop: QueryLoop<ToolContext, ExecutionEventBus>
  /** 解析主 Agent 允许的工具、角色和提示词能力。 */
  private readonly primaryAgentProfile: SoloProfile
  /** 按需子智能体派发器。 */
  private readonly subAgentDispatcher: SubAgentDispatcher
  /** 记忆领域服务，注入给工具和上下文构建器。 */
  private readonly memoryDomainService: MemoryDomain
  /** 知识领域服务，注入给工具和上下文构建器。 */
  private readonly knowledgeDomainService: KnowledgeDomain
  /** 开发工作台领域服务，供相关工具控制目标进程。 */
  private readonly devWorkbenchDomainService: DevWorkbenchDomainService
  /** 系统领域服务，供工具访问项目发现、命令、端口、日志等能力。 */
  private readonly systemDomainService: SystemDomainService
  /** 会话/根目录/浏览器站点上下文管理。 */
  private readonly workspaceRootService: WorkspaceRootService
  /** 文件、命令、Git、代码索引等工作区领域能力。 */
  private readonly workspaceDomainService: WorkspaceDomainService
  /** 工作区内核实例注册表。 */
  private readonly workspaceKernelRegistry: WorkspaceKernelRegistry
  /** Git worktree sandbox lifecycle. */
  private readonly workspaceSandboxService: WorkspaceSandboxService
  /** Serialized sandbox writeback coordinator. */
  private readonly workspaceWritebackCoordinator: WorkspaceWritebackCoordinator
  /** 工具使用的浏览器运行时 API。 */
  private readonly browserRuntime: ToolBrowserRuntimeApi
  /** 桌面控制 sidecar；可注入，否则首次使用时懒创建进程级单例。 */
  private injectedComputerRuntime?: ComputerSidecarManager
  private lazyComputerRuntime?: ComputerSidecarManager
  /** 宿主/系统命令沙盒生命周期。 */
  private readonly hostSandboxService = new HostExecutionSandboxService()
  /** 每次执行开始时读取系统/聊天配置。 */
  private readonly configService: ConfigService
  /** 生成 AI SDK 工具、查询工具描述和权限。 */
  private readonly toolRegistry: ToolRegistry
  /** 会话 manifest / evidence ledger 读取。 */
  private readonly chatStateStore: ChatStateStore
  private readonly onWorkspaceCrewDebugSnapshotChanged: Nullable<
    (event: ChatWorkspaceCrewDebugSnapshotChangedEvent) => void
  >

  constructor(
    components: AgentRunnerComponents,
    domainServices: AgentRunnerDomainServices,
    infrastructure: AgentRunnerInfrastructure
  ) {
    // 依赖按「运行组件 / 领域服务 / 基础设施」三组注入，见 AgentRunnerTypes。
    this.runtimeHelper = components.runtimeHelper
    this.contextHelper = components.contextHelper
    this.codingContextCoordinator = components.codingContextCoordinator
    this.primaryAgentStreamLoop = components.primaryAgentStreamLoop
    this.queryLoop = components.queryLoop
    this.primaryAgentProfile = components.primaryAgentProfile
    this.subAgentDispatcher = components.subAgentDispatcher
    this.memoryDomainService = domainServices.memoryDomainService
    this.knowledgeDomainService = domainServices.knowledgeDomainService
    this.devWorkbenchDomainService = domainServices.devWorkbenchDomainService
    this.systemDomainService = domainServices.systemDomainService
    this.workspaceRootService = domainServices.workspaceRootService
    this.workspaceDomainService = domainServices.workspaceDomainService
    this.workspaceKernelRegistry = domainServices.workspaceKernelRegistry
    this.workspaceSandboxService = domainServices.workspaceSandboxService
    this.workspaceWritebackCoordinator = domainServices.workspaceWritebackCoordinator
    this.browserRuntime = infrastructure.browserRuntime
    this.injectedComputerRuntime = infrastructure.computerRuntime
    this.configService = infrastructure.configService
    this.toolRegistry = infrastructure.toolRegistry
    this.chatStateStore = infrastructure.chatStateStore
    this.onWorkspaceCrewDebugSnapshotChanged =
      toNullable(infrastructure.onWorkspaceCrewDebugSnapshotChanged)
  }

  public cancelWorkspaceCrewInstance(
    parentCrewSessionId: string,
    instanceId: string,
    reason = 'Workspace crew instance cancelled.'
  ): WorkspaceEnvelopeResult[] {
    const runtime = this.crewRuntimes.get(parentCrewSessionId)
    if (!runtime) return []
    return runtime.cancelInstance(instanceId, reason)
  }

  public retryWorkspaceCrewEnvelope(
    parentCrewSessionId: string,
    envelopeId: string,
    reason = 'Workspace crew envelope retried.'
  ): Promise<WorkspaceEnvelopeResult> {
    const runtime = this.crewRuntimes.get(parentCrewSessionId)
    if (!runtime) return Promise.resolve(this.createWorkspaceCrewSessionMissingRetryResult(envelopeId))
    return runtime.retryEnvelope(envelopeId, { reason })
  }

  public reconcileWorkspaceCrewSession(
    parentCrewSessionId: string,
    reason = 'Workspace crew session restored.'
  ): AgentRunRecord[] {
    const runtime = this.crewRuntimes.get(parentCrewSessionId)
    if (!runtime) return []
    return runtime.reconcileOrphanLanes(parentCrewSessionId, reason)
  }

  public clearWorkspaceCrewSession(
    parentCrewSessionId: string,
    reason = 'Workspace crew session cleared.'
  ): WorkspaceEnvelopeResult[] {
    const runtime = this.crewRuntimes.get(parentCrewSessionId)
    if (!runtime) return []
    const results = runtime.registry
      .listInstancesByCrew(parentCrewSessionId)
      .flatMap((instance) => runtime.cancelInstance(instance.instanceId, reason))
    runtime.dispose()
    this.crewRuntimes.delete(parentCrewSessionId)
    this.crewBrowserLeaseCoordinators.delete(parentCrewSessionId)
    return results
  }

  public getWorkspaceCrewPresenceSnapshot(
    parentCrewSessionId: string
  ): Nullable<WorkspaceCrewPresenceSnapshot> {
    const runtime = this.crewRuntimes.get(parentCrewSessionId)
    return runtime ? runtime.broker.buildPresenceSnapshot(parentCrewSessionId) : null
  }

  public getWorkspaceCrewDebugSnapshot(
    parentCrewSessionId: string,
    selectedScope: WorkspaceCrewDebugScope = { kind: 'crew' }
  ): Nullable<CrewDebugSnapshot> {
    const runtime = this.crewRuntimes.get(parentCrewSessionId)
    if (!runtime) return null
    const snapshot = runtime.buildDebugSnapshot(parentCrewSessionId, selectedScope)
    const browserLeaseSnapshot =
      this.crewBrowserLeaseCoordinators.get(parentCrewSessionId)?.buildSnapshot()
    if (!browserLeaseSnapshot) return snapshot

    const browserLeases = [
      browserLeaseSnapshot.foregroundLease,
      ...browserLeaseSnapshot.externalLeases,
    ].filter(isPresent)
    const browserYieldRequests = browserLeaseSnapshot.foregroundYieldRequests.map((request) => ({
      ...request,
      kind: 'browser-yield-request',
    }))
    if (browserLeases.isEmpty && browserYieldRequests.isEmpty) return snapshot

    return {
      ...snapshot,
      leaseSnapshot: {
        leases: [
          ...snapshot.leaseSnapshot.leases,
          ...browserLeases.map((lease) => ({
            ...lease,
            kind: 'browser',
          })),
          ...browserYieldRequests,
        ],
      },
    }
  }

  private createWorkspaceCrewSessionMissingRetryResult(envelopeId: string): WorkspaceEnvelopeResult {
    return {
      envelopeId,
      correlationId: envelopeId,
      status: WorkspaceEnvelopeStatus.Rejected,
      summary: 'Workspace crew session is not active; envelope cannot be retried.',
      artifacts: [],
      error: {
        code: 'workspace-crew-session-missing',
        message: 'Workspace crew session is not active; envelope cannot be retried.',
      },
    }
  }

  /**
   * 解析桌面控制 sidecar：优先用注入实例，否则懒创建一个进程级单例。
   * 只构造管理器对象，不在此处启动子进程；真正的启动由首个工具调用触发。
   */
  private resolveComputerRuntime(): ComputerSidecarManager {
    if (this.injectedComputerRuntime) return this.injectedComputerRuntime
    if (!this.lazyComputerRuntime) {
      this.lazyComputerRuntime = new ComputerSidecarManager({
        onLog: (message) => this.log.debug(message),
      })
    }
    return this.lazyComputerRuntime
  }

  // ─── 主智能体：流式模式 ──────────────────────────────────────────────────
  /** 创建单人工作线程的执行参数快照，然后进入单人循环。 */
  public async streamSoloWorker(
    messages: ModelMessage[],
    config: AgentRunnerConfig,
    events: ExecutionEventBus,
    options: StreamSoloWorkerOptions = {}
  ): Promise<void> {
    // TODO[主链路-23]: AgentRunner 收到执行参数后先冻结系统配置和 sessionId，再进入主 Agent 循环。
    const systemConfig = this.configService.systemConfig
    // 外层执行服务会传入 abortController；没有时创建本地 controller 兜底。
    const abortController = config.abortController ?? new AbortController()
    // sessionId 决定工作区根、浏览器站点、工具上下文等会话状态。
    const sessionId = config.sessionId ?? `window:${config.windowId ?? 0}`
    return this.streamPrimaryAgent(
      messages,
      config,
      systemConfig,
      abortController,
      sessionId,
      events,
      options
    )
  }

  // ─── 主 Agent：统一全能力工作线程 ────────────────────────────────────────

  private async streamPrimaryAgent(
    messages: ModelMessage[],
    config: AgentRunnerConfig,
    systemConfig: ConfigService['systemConfig'],
    abortController: AbortController,
    sessionId: string,
    events: ExecutionEventBus,
    options: StreamSoloWorkerOptions
  ): Promise<void> {
    // TODO[主链路-24]: 主 Agent 先建立 session 上下文、角色/工具能力和工具上下文，然后把 history 交给 SoloStreamLoop。
    return this.workspaceRootService.runWithSessionContext(sessionId, async () => {
      const { surfaceProfile: resolvedSurfaceProfile, ...runtimeConfig } = config
      const browserModeActive = this.workspaceRootService.isBrowserModeActive(sessionId)
      // promptFeatures 会打开额外工具类别；运行态事实（如浏览器模式）在这里统一补齐。
      const requestedPromptFeatures = this.resolveRuntimePromptFeatures({
        promptFeatures: runtimeConfig.promptFeatures,
      })
      const surfaceProfile =
        resolvedSurfaceProfile ?? this.resolveAgentSurfaceProfile(runtimeConfig)
      const loopConfig: AgentRunnerConfig = {
        ...runtimeConfig,
        sessionId,
        agentSurfaceId: surfaceProfile.id,
        abortController,
        execution: runtimeConfig.execution,
        promptFeatures: requestedPromptFeatures,
      }
      const hasProjectWorkspace =
        this.workspaceRootService.hasActiveProjectRoot(sessionId) && !browserModeActive
      const thinkingDepth = loopConfig.thinkingDepth ?? systemConfig.thinkingDepth
      const tinyRunProfileRequested = loopConfig.runProfile === 'tiny'
      // 编码会话追踪器记录本次执行中启用过的工具类别和编码上下文信号。
      // 恢复跨轮次的工具类别授权状态，避免用户每次发消息都要重新批准。
      const approvalRegistryKey = buildApprovalRegistryKey(
        surfaceProfile.id,
        sessionId,
        runtimeConfig.sessionLineage
      )
      const previousApprovedCategories = this.sessionApprovalRegistry.get(approvalRegistryKey)
      const surfaceRunPolicy = AgentSurfaceRegistry.deriveRunPolicy({
        profile: surfaceProfile,
        hasProjectWorkspace,
        browserModeActive,
        promptFeatures: requestedPromptFeatures,
        previousApprovedCategories: (previousApprovedCategories
          ? [...previousApprovedCategories]
          : []
        ),
        autoMemoryEnabled: loopConfig.autoMemoryEnabled ?? true,
      })
      const latestUserText = extractLatestUserTextFromMessages(messages) ?? ''
      const initialActiveToolCategories = activateToolCategoriesForTurnIntent({
        activeCategories: surfaceRunPolicy.initialActiveToolCategories,
        enabledCategories: surfaceRunPolicy.initialToolCategories,
        userText: latestUserText,
      })
      const codingSession = new CodingSessionTracker(
        surfaceRunPolicy.initialToolCategories,
        surfaceRunPolicy.initialPromptFeatures,
        surfaceRunPolicy.restoredApprovedCategories,
        undefined,
        {
          allowedToolCategories: surfaceRunPolicy.allowedToolCategories,
          memoryAutonomyEnabled: surfaceRunPolicy.memoryAutonomyEnabled,
          thinkingDepth,
          toolSurfaceProfile: loopConfig.toolSurfaceProfile,
          runProfile: loopConfig.runProfile,
          activeToolCategories: initialActiveToolCategories,
        }
      )
      const orchestrator = optionalWhen(
        loopConfig.orchestratorMode === 'on',
        createOrchestratorRuntimeState({
          mode: 'on',
          phase: 'Discovery',
          phaseRunId: `solo:${sessionId}:${randomUUID()}`,
          workUnitId: 'solo-work-unit-1',
        })
      )
      // 角色配置解析决定主 Agent 允许暴露给模型的工具和角色提示。
      const resolution = this.primaryAgentProfile.resolve({
        browserModeActive,
        knownToolNames: this.toolRegistry.names,
        hasWorkspaceRoot: hasProjectWorkspace,
        selectedSkillIds: loopConfig.selectedSkillIds,
      })
      // 工具上下文是工具执行时拿到的「能力包」，包含权限、领域服务、浏览器和执行 API。
      const dispatchConfig: AgentConfig = {
        ...loopConfig,
        sessionId,
        agentSurfaceId: surfaceProfile.id,
        abortController,
        execution: loopConfig.execution,
      }
      let hostSandbox: Nullable<HostExecutionSandbox> = null
      let workspaceSandbox: Nullable<WorkspaceSandbox> = null
      let workspaceSandboxWasPreservedAtStart = false
      let preserveWorkspaceSandbox = false
      let preserveWorkspaceSandboxReason: Nullable<string> = null
      let workspaceSandboxWritebackCompleted = false
      const executionTimers = new TimerScope({ name: `AgentRunner.execution.${sessionId}` })
      try {
        hostSandbox = await this.createPrimaryHostSandbox({
          config: loopConfig,
          sessionId,
        })
        workspaceSandbox = await this.tryCreatePrimaryWorkspaceSandbox({
          config: loopConfig,
          hasProjectWorkspace,
          sessionId,
        })
        workspaceSandboxWasPreservedAtStart = workspaceSandbox
          ? this.isPreservedWorkspaceSandbox(workspaceSandbox, {
              sessionId,
              lineage: loopConfig.sessionLineage,
            })
          : false
        const hostSandboxApi = this.createHostSandboxApi(hostSandbox)
        const workspaceSandboxApi = workspaceSandbox
          ? this.createWorkspaceSandboxApi(workspaceSandbox, 'primary')
          : undefined
        const sessionContextSnapshot =
          await this.chatStateStore.loadSessionContextSnapshot(sessionId, loopConfig.workspaceContextId)
        const workspaceCrew = this.createWorkspaceCrewRuntimeForTurn({
          parentCrewSessionId: sessionId,
          abortController,
          config: loopConfig,
          dispatchConfig,
          disabledToolNames: systemConfig.disabledToolNames,
          events,
          hostSandbox: hostSandboxApi,
          resolution,
          thinkingDepth,
        })
        const toolContext = this.contextHelper.buildToolContext({
          abortController,
          config: loopConfig,
          codingSession,
          sessionContext: {
            evidenceLedger: sessionContextSnapshot.evidenceLedger,
            contextViewActive: isPresent(sessionContextSnapshot.contextView),
          },
          roleState: {
            getAllowedToolNames: () => resolution.allowedTools,
            getEnabledToolCategories: () => resolution.enabledToolCategories,
            getResolution: () => resolution,
          },
          disabledToolNames: systemConfig.disabledToolNames,
          memoryDomainService: this.memoryDomainService,
          knowledgeDomainService: this.knowledgeDomainService,
          devWorkbenchDomainService: this.devWorkbenchDomainService,
          systemDomainService: this.systemDomainService,
          workspaceRootService: this.workspaceRootService,
          workspaceDomainService: this.workspaceDomainService,
          workspaceKernelRegistry: this.workspaceKernelRegistry,
          workspaceSandbox: workspaceSandboxApi,
          hostSandbox: hostSandboxApi,
          browserRuntime: this.browserRuntime,
          computerRuntime: this.resolveComputerRuntime(),
          execution: loopConfig.execution,
          events,
          orchestrator,
          workspaceCrew: workspaceCrew
            ? workspaceCrew.runtime.createToolContext(workspaceCrew.sourceInstanceId, true)
            : undefined,
          query: async (task, opts) => this.query(task, toolContext, opts),
          dispatchSubAgent: async (input) =>
            this.subAgentDispatcher.dispatch({
              input,
              parentCtx: toolContext,
              events,
              config: dispatchConfig,
            }),
          readBackgroundJobOutput: loopConfig.readBackgroundJobOutput,
          waitBackgroundJobs: loopConfig.waitBackgroundJobs,
          cancelBackgroundJob: loopConfig.cancelBackgroundJob,
        })
        // 把工具上下文注入追踪器，让提醒调度器可以按工具注册表派生当前可见工具名，
        // 而不是回退到静态 ToolCategoryToolNames（详见 docs/modules/agent-reminders.md）。
        codingSession.attachToolContext(toolContext)
        const contextStartedAt = Date.now()
        events.emitState(ChatRuntimeEvents.phase('collecting-context'))
        this.log.info('智能体上下文收集开始', {
          sessionId,
          agentSurfaceId: surfaceProfile.id,
          hasProjectWorkspace,
        })
        const shouldCollectCodingContext =
          !tinyRunProfileRequested && surfaceRunPolicy.shouldCollectCodingContext
        const codingSignals = shouldCollectCodingContext
          ? await this.codingContextCoordinator.collectSignals(messages, {
              developerContext: loopConfig.developerContext,
              sessionLineage: loopConfig.sessionLineage,
              thinkingDepth: loopConfig.thinkingDepth ?? systemConfig.thinkingDepth,
            })
          : null
        this.log.info('智能体上下文收集结束', {
          sessionId,
          agentSurfaceId: surfaceProfile.id,
          hasProjectWorkspace,
          hasCodingSignals: !!codingSignals,
          durationMs: Date.now() - contextStartedAt,
        })
        // 循环会向 history 追加 assistant/tool 结果；复制数组避免修改调用方消息对象。
        const history: ModelMessage[] = [...messages]
        const executionWallClockDeadlineMs = resolveExecutionWallClockDeadlineMs(
          loopConfig.goalMode
        )
        executionTimers.after(
          executionWallClockDeadlineMs,
          () => {
            if (!abortController.signal.aborted) {
              this.log.warn('执行墙钟超时已到达', {
                sessionId,
                deadlineMs: executionWallClockDeadlineMs,
              })
              abortController.abort()
            }
          },
          { label: 'execution-wall-clock-deadline', unref: true }
        )
        // TODO[主链路-25]: loop.execute 内部每一次 for turn 都代表「一轮模型调用」：构提示词 -> 经统一请求层发起流式请求 -> 消费文本/工具 -> 写回 history。
        const executeLoop = () =>
          this.primaryAgentStreamLoop.execute({
            history,
            config: loopConfig,
            chatConfig: this.configService.chatConfig,
            systemConfig,
            abortController,
            toolContext,
            resolution,
            codingSignals,
            refreshCodingSignals: optionalWhen(shouldCollectCodingContext, (nextHistory) =>
              this.codingContextCoordinator.collectSignals(nextHistory, {
                developerContext: loopConfig.developerContext,
                sessionLineage: loopConfig.sessionLineage,
                thinkingDepth: loopConfig.thinkingDepth ?? systemConfig.thinkingDepth,
              })
            ),
            events,
            consumeGuidance: options.consumeGuidance,
            drainCompletedBackgroundNote: loopConfig.drainCompletedBackgroundNote,
            awaitPendingBackgroundJobs: loopConfig.awaitPendingBackgroundJobs,
          })
        const loopResult = workspaceSandbox
          ? await this.workspaceRootService.runWithSandboxRoot(
              sessionId,
              workspaceSandbox.root,
              executeLoop
            )
          : await executeLoop()

        if (loopResult.status === 'completed') {
          if (workspaceSandbox) {
            try {
              await this.writeBackWorkspaceSandbox(
                workspaceSandbox,
                'primary agent',
                this.createWorkspaceSandboxWritebackVerifier(codingSession, 'primary agent')
              )
              workspaceSandboxWritebackCompleted = true
            } catch (error) {
              // 写回校验未通过不再让整个 execution 失败（agent 已产出回答）。沙箱保留 → 改动不丢，
              // 下次复用；这里记日志后正常收尾。典型成因：沙箱有改动但未记录为工作区编辑（命令副
              // 产物/增量构建），或编辑未跑/未通过验证。
              preserveWorkspaceSandbox = true
              preserveWorkspaceSandboxReason = 'writeback_failed'
              this.log.warn(
                'primary agent sandbox writeback skipped (verification not passed); sandbox preserved',
                AppError.from(error)
              )
            }
          }
          // 循环正常结束后补发 done，执行服务会据此完成 execution。
          events.emitRuntime(ChatRuntimeEvents.done())
        }
      } finally {
        // 执行结束后按本轮最新集合覆盖授权注册表；空集合表示清掉旧授权。
        const approvedNow = codingSession.getSessionApprovedToolCategories()
        if (!approvedNow.isEmpty) {
          this.sessionApprovalRegistry.set(
            approvalRegistryKey,
            new Set<ToolCategoryId>(approvedNow)
          )
        } else {
          this.sessionApprovalRegistry.delete(approvalRegistryKey)
        }
        executionTimers.dispose()
        this.primaryAgentStreamLoop.clearSession(sessionId)
        const sandboxHasUnwrittenEdits =
          workspaceSandbox &&
          !workspaceSandboxWritebackCompleted &&
          isTrue(codingSession.getSnapshot().hasWorkspaceEdits)
        const sandboxCarriesPreservedEdits =
          workspaceSandbox &&
          workspaceSandboxWasPreservedAtStart &&
          !workspaceSandboxWritebackCompleted
        if (sandboxHasUnwrittenEdits) {
          preserveWorkspaceSandbox = true
          preserveWorkspaceSandboxReason ??= 'unwritten_edits_without_writeback'
        } else if (sandboxCarriesPreservedEdits) {
          preserveWorkspaceSandbox = true
          preserveWorkspaceSandboxReason ??= 'reused_preserved_sandbox_not_written_back'
        }
        if (workspaceSandbox && !preserveWorkspaceSandbox) {
          this.forgetPreservedWorkspaceSandbox(workspaceSandbox, {
            sessionId,
            lineage: loopConfig.sessionLineage,
          })
          await this.workspaceSandboxService.cleanupSandbox(workspaceSandbox)
        } else if (workspaceSandbox) {
          this.rememberPreservedWorkspaceSandbox(workspaceSandbox, {
            sessionId,
            lineage: loopConfig.sessionLineage,
          })
          this.log.warn('workspace sandbox preserved', {
            sessionId,
            sandboxId: workspaceSandbox.id,
            sandboxRoot: workspaceSandbox.root,
            sourceRoot: workspaceSandbox.sourceRoot,
            reason: preserveWorkspaceSandboxReason,
          })
        }
        if (hostSandbox) {
          await this.hostSandboxService.cleanupSandbox(hostSandbox)
        }
        // 释放本次执行的子智能体派发计数，避免 dispatchCountByExecution 无界增长。
        // executionKey 必须与 dispatch() 完全一致（同一 resolveSubAgentExecutionKey），
        // 否则并行 workspace context 场景下会清错执行、误杀其他执行的子 Agent。
        this.subAgentDispatcher.clearExecution(
          resolveSubAgentExecutionKey({
            executionId: loopConfig.execution?.executionId,
            sessionId,
            workspaceContextId: loopConfig.workspaceContextId,
          })
        )
      }
    })
  }

  private resolveAgentSurfaceProfile(config: AgentConfig): AgentSurfaceProfile {
    if (config.agentSurfaceId)
      return AgentSurfaceRegistry.resolve({ agentSurfaceId: config.agentSurfaceId })

    return AgentSurfaceRegistry.resolve({ developerContext: config.developerContext })
  }

  private createPrimaryHostSandbox(args: {
    config: AgentConfig
    sessionId: string
  }): Promise<HostExecutionSandbox> {
    return this.hostSandboxService.createSandbox({
      sessionId: args.sessionId,
      ownerExecutionId: args.config.execution?.executionId ?? args.sessionId,
      ownerAgentId: 'primary',
    })
  }

  private createHostSandboxApi(current: HostExecutionSandbox): ToolHostSandboxApi {
    return {
      current,
      createChildSandbox: (input) =>
        this.hostSandboxService.createSandbox({
          sessionId: input.sessionId ?? current.sessionId,
          ownerExecutionId: input.ownerExecutionId,
          ownerAgentId: input.ownerAgentId,
          ownerTaskId: input.ownerTaskId,
          parentSandboxId: input.parentSandboxId ?? current.id,
        }),
      cleanupSandbox: (sandbox) => this.hostSandboxService.cleanupSandbox(sandbox),
    }
  }

  private async tryCreatePrimaryWorkspaceSandbox(args: {
    config: AgentConfig
    hasProjectWorkspace: boolean
    sessionId: string
  }): Promise<Nullable<WorkspaceSandbox>> {
    if (!this.shouldUseWorkspaceSandbox(args)) return null

    const sourceRoot = this.workspaceRootService.getExecutionRootPath(args.sessionId)
    const preserved = this.preservedWorkspaceSandboxes.get(
      this.createWorkspaceSandboxRegistryKey({
        sessionId: args.sessionId,
        sourceRoot,
        lineage: args.config.sessionLineage,
      })
    )
    if (preserved) return preserved

    try {
      return await this.workspaceSandboxService.createSandbox({
        sourceRoot,
        sessionId: args.sessionId,
        ownerExecutionId: args.config.execution?.executionId ?? args.sessionId,
        ownerAgentId: 'primary',
      })
    } catch (error) {
      // 沙箱创建失败（最常见：工作区不是 git 仓库，影子快照拿不到 base commit）不应让整个对话崩。
      // 退化为「不沙箱、直接在工作区运行」——非 git 工作区本就无法 git 沙箱化，直接跑是唯一可行路径。
      this.log.warn(
        'workspace sandbox creation failed; running without sandbox',
        AppError.from(error)
      )
      return null
    }
  }

  private shouldUseWorkspaceSandbox(args: {
    hasProjectWorkspace: boolean
    config: AgentConfig
  }): boolean {
    if (!args.hasProjectWorkspace) return false

    return isTrue(args.config.workspaceSandboxEnabled)
  }

  private createWorkspaceSandboxRegistryKey(args: {
    sessionId: string
    sourceRoot: string
    lineage?: AgentRunnerConfig['sessionLineage']
  }): string {
    const branchId = normalizeSessionLineageId(args.lineage?.activeBranchId)
    const checkpointId = normalizeSessionLineageId(args.lineage?.activeCheckpointId) || 'head'
    if (branchId) return `lineage:${branchId}:${checkpointId}\u0000${args.sourceRoot}`

    return `session:${args.sessionId}\u0000${args.sourceRoot}`
  }

  private rememberPreservedWorkspaceSandbox(
    sandbox: WorkspaceSandbox,
    scope: {
      sessionId: string
      lineage?: AgentRunnerConfig['sessionLineage']
    }
  ): void {
    this.preservedWorkspaceSandboxes.set(
      this.createWorkspaceSandboxRegistryKey({
        sessionId: scope.sessionId,
        sourceRoot: sandbox.sourceRoot,
        lineage: scope.lineage,
      }),
      sandbox
    )
  }

  private forgetPreservedWorkspaceSandbox(
    sandbox: WorkspaceSandbox,
    scope: {
      sessionId: string
      lineage?: AgentRunnerConfig['sessionLineage']
    }
  ): void {
    const key = this.createWorkspaceSandboxRegistryKey({
      sessionId: scope.sessionId,
      sourceRoot: sandbox.sourceRoot,
      lineage: scope.lineage,
    })
    if (this.preservedWorkspaceSandboxes.get(key)?.id === sandbox.id) {
      this.preservedWorkspaceSandboxes.delete(key)
    }
  }

  private isPreservedWorkspaceSandbox(
    sandbox: WorkspaceSandbox,
    scope: {
      sessionId: string
      lineage?: AgentRunnerConfig['sessionLineage']
    }
  ): boolean {
    const key = this.createWorkspaceSandboxRegistryKey({
      sessionId: scope.sessionId,
      sourceRoot: sandbox.sourceRoot,
      lineage: scope.lineage,
    })
    return this.preservedWorkspaceSandboxes.get(key)?.id === sandbox.id
  }

  private createWorkspaceSandboxApi(
    current: WorkspaceSandbox,
    mode: ToolWorkspaceSandboxApi['mode']
  ): ToolWorkspaceSandboxApi {
    return {
      mode,
      current,
      createChildSandbox: (input) =>
        this.workspaceSandboxService.createSandbox({
          sourceRoot: input.sourceRoot ?? current.root,
          sessionId: input.sessionId ?? current.sessionId,
          ownerExecutionId: input.ownerExecutionId,
          ownerAgentId: input.ownerAgentId,
          ownerTaskId: input.ownerTaskId,
          parentSandboxId: input.parentSandboxId ?? current.id,
        }),
      writeBackSandbox: (sandbox, verify) =>
        this.workspaceWritebackCoordinator.writeBack({ sandbox, verify }),
      cleanupSandbox: (sandbox) => this.workspaceSandboxService.cleanupSandbox(sandbox),
    }
  }

  private async writeBackWorkspaceSandbox(
    sandbox: WorkspaceSandbox,
    owner: string,
    verify: NonNullable<WorkspaceWritebackInput['verify']>
  ): Promise<void> {
    const result = await this.workspaceWritebackCoordinator.writeBack({ sandbox, verify })
    if (result.status === 'applied' || result.status === 'noop') return

    throw new AppError('VALIDATION', `${owner} sandbox 写回失败：${result.status}`, undefined, {
      sandboxId: sandbox.id,
      sandboxRoot: sandbox.root,
      sourceRoot: sandbox.sourceRoot,
      changedPaths: result.changedPaths,
      conflicts: result.conflicts,
      verification: result.verification,
      errorMessage: result.errorMessage,
    })
  }

  private createWorkspaceSandboxWritebackVerifier(
    codingSession: CodingSessionTracker,
    owner: string
  ): NonNullable<WorkspaceWritebackInput['verify']> {
    return async ({ changedPaths }) => {
      const snapshot = codingSession.getSnapshot()
      const changedPathSummary = changedPaths.slice(0, 12).join(', ')
      const logs = changedPathSummary ? [`changed paths: ${changedPathSummary}`] : []

      if (!snapshot.hasWorkspaceEdits)
        return {
          passed: false,
          summary: `${owner} sandbox changed files but no workspace edit was recorded`,
          logs,
        }

      if (snapshot.needsVerificationCommand)
        return {
          passed: false,
          summary: `${owner} workspace edits have not been verified after the latest changes`,
          logs,
        }

      if (snapshot.activeVerificationFailure)
        return {
          passed: false,
          summary: `${owner} latest verification failed: ${snapshot.activeVerificationFailure.command}`,
          logs: [...logs, ...snapshot.activeVerificationFailure.issues.slice(0, 5)],
        }

      if (snapshot.latestVerificationStatus !== 'passed')
        return {
          passed: false,
          summary: `${owner} latest verification status is ${snapshot.latestVerificationStatus ?? 'missing'}`,
          logs,
        }

      return {
        passed: true,
        summary: `${owner} verified current workspace edits before sandbox writeback`,
        logs,
      }
    }
  }

  private resolveRuntimePromptFeatures(args: {
    promptFeatures?: readonly ChatPromptFeatureId[]
  }): ChatPromptFeatureId[] {
    // 浏览器不再是 prompt feature，而是独立工作区；浏览器模式由 browserModeActive 直接驱动
    // prompt 段落与工具暴露，这里不再注入 browser 特性。
    return normalizePromptFeatures([...(args.promptFeatures ?? [])])
  }

  private createWorkspaceCrewRuntimeForTurn(args: {
    parentCrewSessionId: string
    abortController: AbortController
    config: AgentRunnerConfig
    dispatchConfig: AgentConfig
    disabledToolNames: string[]
    events: ExecutionEventBus
    hostSandbox: ToolHostSandboxApi
    resolution: ReturnType<SoloProfile['resolve']>
    thinkingDepth: ConfigService['systemConfig']['thinkingDepth']
  }): Nullable<WorkspaceCrewTurnRuntime> {
    const { parentCrewSessionId, ...bridgeArgs } = args
    const projectRoots = this.workspaceRootService
      .listRoots(parentCrewSessionId)
      .filter((root) => isProjectWorkspaceRootSource(root.source))
    if (projectRoots.length < 2) return null

    const activeRootPath = this.workspaceRootService.getActiveRootPath(parentCrewSessionId)
    const sourceIndex = projectRoots.findIndex(
      (root) => root.active || root.path === activeRootPath
    )
    if (sourceIndex < 0) return null

    // session 级长生命周期 runtime：mailbox/futures/presence/run 记录必须跨 turn 存活。
    // 每轮只重新绑定本轮 turn 的执行桥并幂等登记实例，不重建 broker/registry。
    const runtime = this.getOrCreateWorkspaceCrewRuntime(parentCrewSessionId)
    runtime.setExecutionBridge({
      runDelegate: (input) => this.runWorkspaceCrewDelegate(input, bridgeArgs),
    })

    projectRoots.forEach((root, index) => {
      const instanceId = `project-${index + 1}`
      runtime.registerInstance({
        parentCrewSessionId,
        instanceId,
        label: this.createWorkspaceCrewProjectLabel(root.path, instanceId),
        spaceKind: WorkspaceSpaceKind.Project,
        workspaceRoot: root.path,
        runKind: index === sourceIndex ? 'principal' : 'background',
        title: index === sourceIndex
          ? `Principal workspace ${instanceId}`
          : `Background workspace ${instanceId}`,
      })
    })

    const browserSiteContext = this.workspaceRootService.getBrowserSiteContext(parentCrewSessionId)
    if (browserSiteContext) {
      runtime.registerInstance({
        parentCrewSessionId,
        instanceId: 'browser-1',
        label: `Browser ${new URL(browserSiteContext.url).hostname}`,
        spaceKind: WorkspaceSpaceKind.Browser,
        workspaceRoot: browserSiteContext.workspaceRoot,
        runKind: 'background',
        title: 'Background browser workspace browser-1',
      })
    }

    return {
      runtime,
      sourceInstanceId: `project-${sourceIndex + 1}`,
    }
  }

  private getOrCreateWorkspaceCrewRuntime(parentCrewSessionId: string): WorkspaceCrewRuntime {
    const existing = this.crewRuntimes.get(parentCrewSessionId)
    if (existing) return existing
    const created = new WorkspaceCrewRuntime({
      workspaceRootService: this.workspaceRootService,
      onDebugEvent: (event) => this.broadcastWorkspaceCrewDebugSnapshotChanged(event),
    })
    this.crewRuntimes.set(parentCrewSessionId, created)
    return created
  }

  private broadcastWorkspaceCrewDebugSnapshotChanged(event: {
    eventId: string
    parentCrewSessionId: string
    instanceId: string
    runId: Nullable<string>
    envelopeId: Nullable<string>
    sequence: number
    kind: string
  }): void {
    this.onWorkspaceCrewDebugSnapshotChanged?.({
      sessionId: event.parentCrewSessionId,
      eventId: event.eventId,
      sequence: event.sequence,
      kind: event.kind,
      instanceId: event.instanceId,
      runId: toOptional(event.runId),
      envelopeId: toOptional(event.envelopeId),
    })
  }

  private getOrCreateWorkspaceCrewBrowserLeaseCoordinator(
    parentCrewSessionId: string
  ): WorkspaceCrewBrowserLeaseCoordinator {
    const existing = this.crewBrowserLeaseCoordinators.get(parentCrewSessionId)
    if (existing) return existing
    const created = new WorkspaceCrewBrowserLeaseCoordinator({
      activityCoordinator: {
        waitForUserIdle: (sessionId, abortSignal) =>
          this.browserRuntime.waitForUserActivityIdle?.(sessionId, abortSignal) ??
          Promise.resolve({ waited: false, waitedMs: 0 }),
        withModelAction: (sessionId, action) =>
          this.browserRuntime.withModelAction
            ? this.browserRuntime.withModelAction(sessionId, action)
            : action(),
      },
    })
    this.crewBrowserLeaseCoordinators.set(parentCrewSessionId, created)
    return created
  }

  private createWorkspaceCrewBrowserLeaseGate(
    input: WorkspaceCrewDelegateExecutionInput
  ): WorkspaceCrewBrowserLeaseToolGate {
    const coordinator = this.getOrCreateWorkspaceCrewBrowserLeaseCoordinator(
      input.targetInstance.parentCrewSessionId
    )
    const background = input.sourceInstance.instanceId !== input.targetInstance.instanceId

    return {
      runPageAction: async <T>({
        browserSessionId,
        browserContext,
        abortSignal,
        needsCookieCapability,
        action,
      }: {
        browserSessionId: string
        browserContext: BrowserSiteContext
        abortSignal: AbortSignal
        needsCookieCapability?: boolean
        action: () => Promise<T>
      }): Promise<T> => {
        const driverKind = background ? 'external' : 'foreground'
        const lease = await coordinator.acquireBrowserLease({
          parentCrewSessionId: input.targetInstance.parentCrewSessionId,
          instanceId: input.targetInstance.instanceId,
          laneSourceSessionId: input.laneSourceSessionId,
          driverKind,
          background,
          waitForUserIdle: !background,
          needsCookieCapability,
          abortSignal,
        })

        try {
          if (driverKind === 'external') {
            const launchBackgroundBrowserPage =
              this.browserRuntime.launchBackgroundBrowserPage?.bind(this.browserRuntime)
            if (!launchBackgroundBrowserPage) {
              coordinator.requestForegroundYield({
                parentCrewSessionId: input.targetInstance.parentCrewSessionId,
                instanceId: input.targetInstance.instanceId,
                laneSourceSessionId: input.laneSourceSessionId,
                reason: 'CloakBrowser driver is unavailable for background crew browser lane.',
              })
              throw new AppError(
                'CONFLICT',
                'Crew background browser delegate requires a CloakBrowser driver.'
              )
            }

            await launchBackgroundBrowserPage(browserSessionId, browserContext, {}, abortSignal)
          }

          return await lease.runWithModelAction(action)
        } finally {
          lease.release()
        }
      },
    }
  }

  private async runWorkspaceCrewDelegate(
    input: WorkspaceCrewDelegateExecutionInput,
    args: WorkspaceCrewBridgeArgs
  ): Promise<WorkspaceEnvelopeResult> {
    // 委托子 agent 的取消信号 = 本轮 turn 被取消 OR 委托自身截止到点。
    // 两者任一触发都 abort 目标子 agent，避免超时后 worker 泄漏到整体执行 deadline。
    const delegateAbortController = new AbortController()
    const abortDelegate = (reason: unknown): void => {
      if (!delegateAbortController.signal.aborted) delegateAbortController.abort(reason)
    }
    if (args.abortController.signal.aborted) abortDelegate(args.abortController.signal.reason)
    else
      args.abortController.signal.addEventListener(
        'abort',
        () => abortDelegate(args.abortController.signal.reason),
        { once: true }
      )
    if (input.abortSignal.aborted) abortDelegate(input.abortSignal.reason)
    else
      input.abortSignal.addEventListener(
        'abort',
        () => abortDelegate(input.abortSignal.reason),
        { once: true }
      )

    const readonly = input.envelope.constraints.readonly
    const browserTarget = input.targetInstance.spaceKind === WorkspaceSpaceKind.Browser
    const backgroundBrowserTarget =
      browserTarget && input.sourceInstance.instanceId !== input.targetInstance.instanceId
    const enabledToolCategories: ToolCategoryId[] = browserTarget
      ? ['general', 'browser']
      : readonly
      ? ['general', 'workspace-inspect']
      : ['general', 'workspace-inspect', 'workspace-edit', 'workspace-execute']
    const delegateToolCategories: ToolCategoryId[] = browserTarget
      ? ['browser']
      : readonly
      ? ['workspace-inspect']
      : ['workspace-inspect', 'workspace-edit', 'workspace-execute']
    let laneWorkspaceSandbox: Nullable<WorkspaceSandbox> = null
    if (!readonly) {
      const workspaceRoot = input.workspaceRoot ?? input.targetInstance.root
      if (!workspaceRoot)
        return {
          envelopeId: input.envelope.envelopeId,
          correlationId: input.envelope.correlationId,
          status: WorkspaceEnvelopeStatus.Failed,
          summary: 'Crew write delegate target has no workspace root.',
          artifacts: [],
          error: {
            code: 'CREW_WRITE_TARGET_MISSING_ROOT',
            message: 'Crew write delegate target has no workspace root.',
          },
        }
      laneWorkspaceSandbox = await this.workspaceSandboxService.createSandbox({
        sourceRoot: workspaceRoot,
        sessionId: input.laneSourceSessionId,
        ownerExecutionId: args.config.execution?.executionId ?? input.laneSourceSessionId,
        ownerAgentId: 'crew-delegate',
        ownerTaskId: input.envelope.envelopeId,
      })
    }
    const laneWorkspaceSandboxApi = laneWorkspaceSandbox
      ? this.createWorkspaceSandboxApi(laneWorkspaceSandbox, 'primary')
      : undefined

    const targetCodingSession = new CodingSessionTracker(
      enabledToolCategories,
      [],
      [],
      undefined,
      {
        allowedToolCategories: enabledToolCategories,
        memoryAutonomyEnabled: false,
        thinkingDepth: args.thinkingDepth,
        toolSurfaceProfile: args.config.toolSurfaceProfile,
        runProfile: args.config.runProfile,
        activeToolCategories: enabledToolCategories,
      }
    )
    const targetWorkspaceContextId =
      input.targetInstance.instanceId === input.sourceInstance.instanceId
        ? args.config.workspaceContextId
        : input.laneSourceSessionId
    const targetConfig: AgentConfig = {
      ...args.config,
      sessionId: input.laneSourceSessionId,
      workspaceContextId: targetWorkspaceContextId,
      abortController: delegateAbortController,
      workspaceSandboxEnabled: !readonly,
      promptFeatures: [],
      browserControlMode: backgroundBrowserTarget ? 'code-first' : args.config.browserControlMode,
    }
    const targetDispatchConfig: AgentConfig = {
      ...args.dispatchConfig,
      sessionId: input.laneSourceSessionId,
      workspaceContextId: targetWorkspaceContextId,
      abortController: delegateAbortController,
      workspaceSandboxEnabled: !readonly,
      promptFeatures: [],
      browserControlMode: backgroundBrowserTarget
        ? 'code-first'
        : args.dispatchConfig.browserControlMode,
    }
    const targetToolContextRef: { current: Nullable<ToolContext> } = { current: null }
    const targetToolContext = this.contextHelper.buildToolContext({
      abortController: delegateAbortController,
      config: targetConfig,
      codingSession: targetCodingSession,
      sessionContext: {
        evidenceLedger: [],
        contextViewActive: false,
      },
      roleState: {
        getAllowedToolNames: () => args.resolution.allowedTools,
        getEnabledToolCategories: () => enabledToolCategories,
        getResolution: () => args.resolution,
      },
      disabledToolNames: args.disabledToolNames,
      memoryDomainService: this.memoryDomainService,
      knowledgeDomainService: this.knowledgeDomainService,
      devWorkbenchDomainService: this.devWorkbenchDomainService,
      systemDomainService: this.systemDomainService,
      workspaceRootService: this.workspaceRootService,
      workspaceDomainService: this.workspaceDomainService,
      workspaceKernelRegistry: this.workspaceKernelRegistry,
      hostSandbox: args.hostSandbox,
      workspaceSandbox: laneWorkspaceSandboxApi,
      browserRuntime: this.browserRuntime,
      workspaceCrewBrowserLease: browserTarget
        ? this.createWorkspaceCrewBrowserLeaseGate(input)
        : undefined,
      computerRuntime: this.resolveComputerRuntime(),
      execution: args.config.execution,
      events: args.events,
      query: async (task, opts) => {
        if (!targetToolContextRef.current) {
          throw new AppError('INTERNAL', 'Workspace crew lane context is not ready.')
        }
        return this.query(task, targetToolContextRef.current, opts)
      },
    })
    targetToolContextRef.current = targetToolContext
    targetCodingSession.attachToolContext(targetToolContext)

    try {
      const dispatchDelegate = () =>
        this.subAgentDispatcher.dispatch({
          input: {
            agentName: 'CrewDelegate',
            subagentType: browserTarget ? 'browser' : readonly ? 'explore' : 'edit',
            toolScope: 'custom',
            toolCategories: delegateToolCategories,
            prompt: this.buildWorkspaceCrewDelegatePrompt(input),
            description: `Crew delegate ${input.envelope.envelopeId}`,
            mode: 'sync',
            readonly,
          },
          parentCtx: targetToolContext,
          events: args.events,
          config: targetDispatchConfig,
        })

      const rawText = await this.workspaceRootService.runWithSessionContext(
        input.laneSourceSessionId,
        () =>
          laneWorkspaceSandbox
            ? this.workspaceRootService.runWithSandboxRoot(
                input.laneSourceSessionId,
                laneWorkspaceSandbox.root,
                dispatchDelegate
              )
            : dispatchDelegate()
      )

      const result = this.createWorkspaceCrewDelegateResult(input, rawText)
      if (laneWorkspaceSandbox && result.status === WorkspaceEnvelopeStatus.Completed) {
        await this.writeBackWorkspaceSandbox(
          laneWorkspaceSandbox,
          'crew delegate',
          this.createWorkspaceSandboxWritebackVerifier(targetCodingSession, 'crew delegate')
        )
      }
      return result
    } finally {
      if (laneWorkspaceSandbox) {
        try {
          await this.workspaceSandboxService.cleanupSandbox(laneWorkspaceSandbox)
        } catch (error) {
          this.log.warn('crew lane workspace sandbox cleanup failed', {
            sessionId: input.laneSourceSessionId,
            sandboxId: laneWorkspaceSandbox.id,
            sandboxRoot: laneWorkspaceSandbox.root,
            sourceRoot: laneWorkspaceSandbox.sourceRoot,
            error,
          })
        }
      }
    }
  }

  private buildWorkspaceCrewDelegatePrompt(input: WorkspaceCrewDelegateExecutionInput): string {
    const contextRefs = input.envelope.contextRefs.isEmpty
      ? 'none'
      : input.envelope.contextRefs
          .map((ref) => `- ${ref.kind}:${ref.artifactId} ${ref.label} -> ${ref.ref}`)
          .join('\n')
    const constraints = input.envelope.constraints.readonly
      ? 'Constraints: readonly=true; do not request workspace writes; do not infer or ask for parent transcript.'
      : 'Constraints: readonly=false; write only through workspace-edit tools in the target root; verify before finishing; do not infer or ask for parent transcript.'

    return [
      'Crew workspace delegate envelope.',
      `Envelope: ${input.envelope.envelopeId}`,
      `Correlation: ${input.envelope.correlationId}`,
      `From instance: ${input.sourceInstance.instanceId}`,
      `Target instance: ${input.targetInstance.instanceId}`,
      `Target root: ${input.workspaceRoot ?? 'none'}`,
      constraints,
      `Explicit context refs:\n${contextRefs}`,
      `Task:\n${input.envelope.prompt}`,
    ].join('\n\n')
  }

  private createWorkspaceCrewDelegateResult(
    input: WorkspaceCrewDelegateExecutionInput,
    rawText: string
  ): WorkspaceEnvelopeResult {
    const parsed = parseSubAgentToolResult(rawText)
    const summary = parsed?.summary ?? rawText.trim()
    const status =
      parsed?.status === 'completed'
        ? WorkspaceEnvelopeStatus.Completed
        : parsed?.status === 'aborted'
          ? WorkspaceEnvelopeStatus.Cancelled
          : WorkspaceEnvelopeStatus.Failed

    return {
      envelopeId: input.envelope.envelopeId,
      correlationId: input.envelope.correlationId,
      status,
      summary,
      artifacts: parsed?.thread_id
        ? [
            {
              artifactId: parsed.thread_id,
              kind: 'worker-thread',
              label: 'Crew delegate worker thread',
              ref: `worker-thread:${input.sourceInstance.parentCrewSessionId}:${parsed.thread_id}`,
            },
          ]
        : [],
      error:
        status === WorkspaceEnvelopeStatus.Completed
          ? undefined
          : {
              code: `SUB_AGENT_${parsed?.status?.toUpperCase() ?? 'FAILED'}`,
              message: summary,
            },
    }
  }

  private createWorkspaceCrewProjectLabel(path: string, fallback: string): string {
    return path.split(/[\\/]/).filter(Boolean).at(-1) ?? fallback
  }

  // ─── 子智能体：query 模式（ctx.query 调用） ─────────────────────────────────

  /**
   * 子智能体复用主智能体同一套循环，但以 generate 模式运行（不推流式事件）。
   * 返回最终文本结果，由工具作为 tool_result 返回给上层 LLM。
   *
   * 主智能体的 abortSignal 透传，主线程被取消子智能体自动取消。
   *
   * 上下文隔离：在进入子循环前，为子智能体派生独立的编码会话追踪器，
   * 使并发子智能体之间、以及子与主之间的编辑/验证/去重/审批等易变运行态互不串味。
   * 子循环成功结束后只把编辑/验证 snapshot 汇总回父线程，供 sandbox 写回门禁和提醒使用；
   * 工作区文件等持久副作用仍由共享服务与 WriteLeaseCoordinator 协调。
   */
  public async query(
    task: string,
    parentCtx: ToolContext,
    opts: SubAgentOptions = {}
  ): Promise<string> {
    const systemConfig = this.configService.systemConfig
    // 生产环境编码会话恒为真实编码会话追踪器，必走派生隔离；
    // 仅极简测试替身可能未实现 forkForSubAgent，此时回退为共享（不影响生产隔离）。
    let subAgentParentCtx: ToolContext = {
      ...parentCtx,
      codingSession: parentCtx.codingSession.forkForSubAgent?.() ?? parentCtx.codingSession,
    }

    let childHostSandbox: Nullable<HostExecutionSandbox> = null
    try {
      if (parentCtx.hostSandbox) {
        childHostSandbox = await parentCtx.hostSandbox.createChildSandbox({
          sessionId: parentCtx.sessionId,
          ownerExecutionId: parentCtx.execution?.executionId ?? parentCtx.sessionId,
          ownerAgentId: opts.identity ?? opts.roleId ?? 'sub-agent',
          ownerTaskId: task.slice(0, 120),
          parentSandboxId: parentCtx.hostSandbox.current.id,
        })
        subAgentParentCtx = {
          ...subAgentParentCtx,
          hostSandbox: {
            ...parentCtx.hostSandbox,
            current: childHostSandbox,
          },
        }
      }

      // 子智能体不直接向渲染进程推流，最终文本作为父工具调用的结果返回。
      const executeQuery = () =>
        this.queryLoop.execute({
          task,
          opts: {
            ...opts,
            consumeRelayedGuidance: opts.consumeRelayedGuidance,
          },
          parentCtx: subAgentParentCtx,
          chatConfig: this.configService.chatConfig,
          systemConfig,
          collectCodingContextSignals: (messages) =>
            this.codingContextCoordinator.collectSignals(messages, {
              developerContext: subAgentParentCtx.developerContext,
              sessionLineage: subAgentParentCtx.sessionLineage,
              thinkingDepth: opts.runtimeOverride?.thinkingDepth ?? systemConfig.thinkingDepth,
            }),
        })
      const sandbox = subAgentParentCtx.workspaceSandbox?.current
      const result = sandbox
        ? await this.workspaceRootService.runWithSandboxRoot(
            subAgentParentCtx.sessionId,
            sandbox.root,
            executeQuery
          )
        : await executeQuery()

      if (subAgentParentCtx.codingSession !== parentCtx.codingSession) {
        parentCtx.codingSession.mergeSnapshot?.(subAgentParentCtx.codingSession.getSnapshot())
      }

      return result
    } finally {
      if (childHostSandbox) {
        await parentCtx.hostSandbox?.cleanupSandbox(childHostSandbox)
      }
    }
  }
}

function buildApprovalRegistryKey(
  surfaceId: string,
  sessionId: string,
  lineage: AgentRunnerConfig['sessionLineage']
): string {
  const branchId = normalizeSessionLineageId(lineage?.activeBranchId) || 'branch:unknown'
  const checkpointId = normalizeSessionLineageId(lineage?.activeCheckpointId) || 'head'
  return `${surfaceId}:${sessionId}:${branchId}:${checkpointId}`
}

function resolveExecutionWallClockDeadlineMs(goalMode?: AgentConfig['goalMode']): number {
  return isTrue(goalMode) ? GoalExecutionWallClockDeadlineMs : DefaultExecutionWallClockDeadlineMs
}

export { AgentRunner }
export type { AgentRunnerConfig }
