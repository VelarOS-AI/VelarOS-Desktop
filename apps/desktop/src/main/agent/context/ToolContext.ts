import {
  type AgentRuntimeCapabilityPorts,
  type AgentSkillRepository,
  type ChatContextRetrievalService,
  type ExecutionEventBus,
  isExecutionModeSelected,
} from '@velaros-ai/agent'
import type {
  ActiveContextGovernanceOptions,
  ActiveContextListOptions,
  ActiveContextUpsertInput,
  AgentModelInputModality,
  AgentWorkflowDefinition,
  AgentWorkflowRunResult,
  ChatContextEvidenceRecord,
  ToolApprovalRiskLevel,
  ToolCategoryId,
  ToolConfirmationDecisionOptions,
  ToolSurfaceProfileId,
} from '@velaros-ai/agent/protocol'
import type { ToolAvailabilityScope } from '@velaros-ai/agent/protocol'
import {
  type ApprovalPort,
  defaultDenyApprovalPort,
  defaultUnsupportedInteractionPort,
  type InteractionPort,
} from '@velaros-ai/agent/tool-contract'
import type { BrowserActionPolicyConfig } from '@velaros-ai/browser/core'
import type { ComputerSidecarManager } from '@velaros-ai/computer/runtime'
import {
  isEmpty,
  isFalse,
  isNonBlankString,
  isPresent,
  Log,
  optionalWhen,
  toNullable,
  toOptional,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { asRecord } from '@velaros-ai/core/utils/unknownJsonRecord'
import type { GameTurnContextCoordinator } from '@velaros-ai/game/composition/turn-context'
import type { MemoryDomain, MemoryScopeId } from '@velaros-ai/memory'
import type { MemoryStoreBackend } from '@velaros-ai/memory/backend'
import type { KnowledgeDomain, KnowledgeSearchResult } from '@velaros-ai/memory/knowledge'
import type { OfficeHostApi } from '@velaros-ai/office/contracts'

import {
  type GameRuntimeState,
  type GameStageDebugSnapshot,
  type GameStageScreenshotResult,
  type GameStageSnapshot,
  type PermissionConfirmationMode,
} from '@velaros/ipc'

import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { resolveWorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import { resolveDesktopMemoryScope } from '../../memory/DesktopMemoryScope'
import type { ActiveContextStore } from '../../storage/chat/ActiveContextStore'
import { ChatContextPayloadStoreAdapter } from '../../storage/chat/ContextPayloadStoreAdapter'
import type { ChatPayloadStore } from '../../storage/chat/PayloadStore'
import type { SystemDomainService } from '../../system/domain/Service'
import type { SystemNotificationService } from '../../system/notifications/SystemNotificationService'
import { desktopDevelopmentToolApi } from '../../tools/collections/development/CodeIntelligence'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import type {
  AgentConfig,
  DelegationInspectionInput,
  DelegationInspectionResult,
  DesktopToolCodingSessionApi,
  SubAgentDispatchInput,
  SubAgentOptions,
  ToolBrowserRuntimeApi,
  ToolCodingSessionApi,
  ToolContext,
  ToolExecutionApi,
  ToolPermission,
  ToolSchedulingApi,
} from '../../tools/ToolTypes'
import type {
  ProjectKernelRegistry,
  WorkspaceDomainService,
  WorkspaceRootService,
} from '../../workspace/domain'
import type { AgentRoleResolution } from '../AgentRoleEngine'

import { BrowserToolContext } from './BrowserTools'
import { ComputerToolContext } from './ComputerTools'
import { DesktopGameToolContext } from './GameTools'
import { ProjectToolContextBuilder } from './ProjectTools'
import { SystemToolContext } from './SystemTools'
import { resolveUnattendedConfirmationRejection } from './UnattendedToolPolicy'

interface CodingContextSignals {
  /** 当前工作区根路径。 */
  workspaceRoot: string
  /** 当前消息中明确提到或已打开的路径。 */
  currentPaths: string[]
  /** 从用户任务中推断出的路径提示。 */
  taskPathHints: string[]
  /** 从项目结构中推断的重要路径。 */
  structuralPaths: string[]
  /** 符号名、函数名、类名等提示。 */
  symbolHints: string[]
  /** 普通知识检索结果。 */
  knowledgeHits: KnowledgeSearchResult[]
  /** 代码知识检索结果。 */
  codeKnowledgeHits: KnowledgeSearchResult[]
}

interface BuildToolContextArgs {
  /** 本次执行的中止控制器。 */
  abortController: AbortController
  /** 智能体配置中与工具上下文相关的字段。 */
  config: Pick<
    AgentConfig,
    | 'grantedPermissions'
    | 'windowId'
    | 'sessionId'
    | 'locale'
    | 'selectedSkillIds'
    | 'skillArguments'
    | 'sessionLineage'
    | 'developerContext'
    | 'agentSurfaceId'
    | 'permissionConfirmationMode'
    | 'unattended'
    | 'promptFeatures'
    | 'modelSelection'
  > & {
    browserActionPolicy?: LooseOptional<BrowserActionPolicyConfig>
    browserSessionId?: LooseOptional<string>
  }
  /** 代码会话追踪器。 */
  codingSession: DesktopToolCodingSessionApi
  /** 角色状态延迟读取器，允许工具上下文看到最新角色解析。 */
  roleState: {
    getAllowedToolNames: () => string[]
    getEnabledToolCategories: () => ToolCategoryId[]
    getResolution: () => AgentRoleResolution
  }
  /** 记忆领域服务（树档自己的治理面：树状态/完整性/Dream/证据可用性）。 */
  memoryDomainService: MemoryDomain
  /**
   * 本次装配选中的记忆权威后端。
   *
   * 记忆工具的四个动词（写入/召回/读单条/归档）走它，**不走 domain**：domain 恒等于 SQLite
   * 记忆树，而权威层出厂已是文件后端。两者分叉的后果不是报错，是「模型记下的」和「自动记住的」
   * 各写各的库、互相召不回——一个看起来在工作的分裂产品。
   */
  memoryStoreBackend: MemoryStoreBackend
  /** 知识领域服务。 */
  knowledgeDomainService: KnowledgeDomain
  /** 系统设置里禁用的工具名。 */
  disabledToolNames: string[]
  /** 宿主组装的能力策略与扩展端口；必须贯穿规划、发现、校验和工具执行。 */
  capabilityPorts?: AgentRuntimeCapabilityPorts
  /** 系统领域服务。 */
  systemDomainService: SystemDomainService
  /** 工作区根上下文服务。 */
  workspaceRootService: WorkspaceRootService
  /** 工作区领域服务。 */
  workspaceDomainService: WorkspaceDomainService
  /** 工作区内核实例注册表。 */
  workspaceKernelRegistry: ProjectKernelRegistry
  /** 当前任务级 workspace sandbox scope；仅宿主内部使用。 */
  workspaceSandbox?: ToolContext['workspaceSandbox']
  /** 当前任务级 host execution sandbox scope；仅宿主内部使用。 */
  hostSandbox?: ToolContext['hostSandbox']
  /** 浏览器运行时；没有时浏览器工具会不可用或报错。 */
  browserRuntime?: ToolBrowserRuntimeApi
  /** 桌面控制 sidecar；没有时 Computer Use 工具返回不可用。 */
  computerRuntime?: ComputerSidecarManager
  /** 执行 API，用于确认/输入/计划/任务。 */
  execution?: LooseOptional<ToolExecutionApi>
  /** 执行事件总线，用于工具上下文发出 runtime phase。 */
  events?: ExecutionEventBus
  /** 委派治理检查器。 */
  inspectDelegation?: (input: DelegationInspectionInput) => Promise<DelegationInspectionResult>
  /** 子智能体查询入口。 */
  query: (task: string, opts?: SubAgentOptions) => Promise<string>
  /** 主智能体按需派发子智能体。 */
  dispatchSubAgent?: (input: SubAgentDispatchInput) => Promise<string>
  /** 主智能体执行声明式多 Agent Workflow。 */
  runAgentWorkflow?: (input: AgentWorkflowDefinition) => Promise<AgentWorkflowRunResult>
  /** 读取当前会话拥有的内核后台 job 输出。 */
  readBackgroundJobOutput?: ToolContext['readBackgroundJobOutput']
  /** 等待当前会话拥有的内核后台 job。 */
  waitBackgroundJobs?: ToolContext['waitBackgroundJobs']
  /** 取消当前会话拥有的内核后台 job。 */
  cancelBackgroundJob?: ToolContext['cancelBackgroundJob']
  /** 已压缩会话上下文的按需检索服务。 */
  contextRetrievalService?: ChatContextRetrievalService
  /** Context OS runtime evidence ledger（召回索引构建的证据源之一）。 */
  sessionContext?: {
    evidenceLedger?: readonly ChatContextEvidenceRecord[]
  }
}

/**
 * 智能体工具上下文构建器。
 *
 * 把领域服务、权限配置、会话/根目录状态、角色状态包装成 ToolContext，
 * 让工具只依赖一个上下文对象，不直接碰主进程全局服务。
 */
/**
 * **能力注入面**：把 Desktop 宿主的一堆具体服务，装配成工具执行时唯一能看见的那个 `ToolContext`。
 *
 * ## 从哪读起
 * 只有一个入口 {@link ToolContextBuilder.buildToolContext}。它长，但形状是平的：
 * 先算派生量（会话键、空间身份、模式开关）→ 逐域委托给 `*ToolContext` 辅助类
 * （workspace / browser / computer / system / game）→ 把各域 API 拼成 shell 返回。
 * **域能力不写在本文件里**——想改浏览器工具能拿到什么，去 `BrowserTools.ts`，不是这里。
 *
 * ## 三条贯穿全文件的所有权铁律
 * 1. **空间身份的唯一权威是会话的「声明空间」**，不是运行态推断。
 *    `isBrowserModeActive`（身份，看 SpaceDescriptor 的 binding）与 `isBrowserSiteBound`
 *    （可用性，看站点真绑没绑）必须分开——把两者合取过一次，结果是浏览器空间的起始页判不出
 *    browser 身份、浏览器工具整族隐身，而绑站点本身又需要浏览器工具，死锁。详见 `buildToolContext` 内注释。
 * 2. **审批与交互走端口，不走 `ctx.execution!`**。`execution` 可能为空（web 桥 / 无人值守），
 *    此时给的是 `defaultDenyApprovalPort`（fail-closed 地板）与 `defaultUnsupportedInteractionPort`，
 *    而不是让调用点撞 null。**任何新增的"要问用户"的能力都必须挂在这两个端口上。**
 * 3. **晚到的服务用 `attach*` 回填，不用构造注入**。scheduler / 系统通知在 Composition 里晚于
 *    本 builder 构建；未回填时对应工具报「能力不可用」而不是崩。
 *
 * ## 确认闸（安全门，改前先读）
 * `buildSessionExecutionApi` 把原始 `execution` 包一层，是**全部工具确认策略的唯一收口**：
 * - `requireManualApproval` 与 `:dangerous` 风险域在 `never-ask` 下**也**拦——否则"实施此计划？"
 *   和 `rm -rf` 会被一律放行，门形同虚设；
 * - 同一 `riskScope` 的并发确认共用一个在飞 promise（`pendingConfirmations`），
 *   避免同一批工具调用把同一个问题问用户 N 遍；
 * - 带用户动作卡或要求人工批准的确认**不进复用表**（`resolveReusableConfirmationKey` 返回 null）：
 *   卡片是一次性的，复用会让第二张卡拿到第一张卡的答案。
 *
 * ## 一个已知的非显然取舍
 * `listTools` / `listToolCategories` 需要一个 `ToolContext` 才能做可见性判断，而它们自己又是
 * `ToolContext` 的字段——于是用 `createLookupContext()` 造一个**列表能力为空**的查找用上下文来断环。
 * 代价是每次列举都重建一个 shell（纯闭包引用的对象展开，不重跑域装配）。想优化成缓存的话注意：
 * shell 里的 `getCurrentVisibleTool*` 是有状态的，缓存等于让查找上下文看到过期的可见集。
 */
class ToolContextBuilder {
  constructor(
    /** 工具注册表，用于列出工具与工具分类。 */
    private readonly toolRegistry: ToolRegistry,
    /** 活跃上下文存储，用于跨轮次保留计划/决策/约束。 */
    private readonly activeContextStore: ActiveContextStore,
    /** 隐藏系统工作区载荷存储，用于上下文内容寻址与换出。 */
    chatPayloadStore: ChatPayloadStore,
    /** 历史会话/工具载荷的按需检索服务。 */
    private readonly contextRetrievalService: ChatContextRetrievalService,
    /** 技能仓库；未注入时技能按需读取能力为空，保持测试/轻量运行时兼容。 */
    private readonly skillRepository?: AgentSkillRepository,
    /** Project 工具上下文构建器。 */
    private readonly projectContextBuilder = new ProjectToolContextBuilder(),
    /** 浏览器工具上下文构建辅助。 */
    private readonly browserContextHelper = new BrowserToolContext(),
    /** 桌面控制工具上下文构建辅助。 */
    private readonly computerContextHelper = new ComputerToolContext(),
    /** 系统工具上下文构建辅助。 */
    private readonly systemContextHelper = new SystemToolContext(),
    /** 游戏能力上下文构建辅助；内部按 session 保留 dev server/page 生命周期。 */
    private readonly gameContextHelper = new DesktopGameToolContext(),
    private readonly contextPayloadStore = new ChatContextPayloadStoreAdapter(chatPayloadStore)
  ) {}

  /**
   * 定时任务管理服务。
   *
   * scheduler 在 Composition 里晚于 ToolContextBuilder 构建（其 runner 依赖 soloExecutionService），
   * 因此不走构造注入，而由 Composition 在服务就绪后 {@link attachSchedulingService} 回填。
   * 未回填时定时任务管理工具会返回「能力不可用」，不会崩。
   */
  private schedulingApi?: ToolSchedulingApi
  private systemNotificationService?: Pick<SystemNotificationService, 'send'>

  /** 在 scheduler 服务就绪后回填定时任务管理能力（见字段注释）。 */
  public attachSchedulingService(scheduling: ToolSchedulingApi): void {
    this.schedulingApi = scheduling
  }

  /** 在系统通知服务就绪后回填 OS 通知能力。 */
  public attachSystemNotificationService(
    systemNotificationService: Pick<SystemNotificationService, 'send'>
  ): void {
    this.systemNotificationService = systemNotificationService
  }

  public configureGameRuntime(input: {
    isActive: () => boolean
    turnContext: GameTurnContextCoordinator
  }): void {
    this.gameContextHelper.setActivationResolver(input.isActive)
    this.gameContextHelper.setTurnContextCoordinator(input.turnContext)
  }

  /** 装配根注入游戏能力的长命宿主接线；没有它，舞台上的运行控制只能等 agent 先跑一轮。 */
  public configureGameHost(input: Parameters<DesktopGameToolContext['configureHost']>[0]): void {
    this.gameContextHelper.configureHost(input)
  }

  public getGameStageSnapshot(sessionId: string): GameRuntimeState {
    return this.gameContextHelper.getStageSnapshot(sessionId)
  }

  public readGameStageSnapshot(
    sessionId: string,
    projectRoot: Nullable<string>
  ): Promise<GameStageSnapshot> {
    return this.gameContextHelper.readStageSnapshot(sessionId, projectRoot)
  }

  public runGameFromStage(
    sessionId: string,
    projectRoot: Nullable<string>,
    request: { readonly sceneId?: string; readonly restart?: boolean }
  ): Promise<void> {
    return this.gameContextHelper.runFromStage(sessionId, projectRoot, request)
  }

  public stopGameFromStage(
    sessionId: string,
    projectRoot: Nullable<string>,
    force: boolean
  ): Promise<void> {
    return this.gameContextHelper.stopFromStage(sessionId, projectRoot, force)
  }

  public reloadGameStagePage(sessionId: string, projectRoot: Nullable<string>): Promise<void> {
    return this.gameContextHelper.reloadPageFromStage(sessionId, projectRoot)
  }

  public captureGameStageScreenshot(
    sessionId: string,
    projectRoot: Nullable<string>
  ): Promise<GameStageScreenshotResult> {
    return this.gameContextHelper.screenshotFromStage(sessionId, projectRoot)
  }

  public readGameStageDebugSnapshot(sessionId: string): Promise<GameStageDebugSnapshot> {
    return this.gameContextHelper.readStageDebugSnapshot(sessionId)
  }

  public setGameStageOverlayVisible(sessionId: string, visible: boolean): Promise<void> {
    return this.gameContextHelper.setStageOverlayVisible(sessionId, visible)
  }

  public attachGameStage(sessionId: string, webContentsId: number): Promise<void> {
    return this.gameContextHelper.attachStage(sessionId, webContentsId)
  }

  public detachGameStage(sessionId: string): Promise<void> {
    return this.gameContextHelper.detachStage(sessionId)
  }

  public subscribeGameStage(listener: (snapshot: GameRuntimeState) => void): () => void {
    return this.gameContextHelper.subscribeStage(listener)
  }

  public disposeGameSession(sessionId: string): Promise<void> {
    return this.gameContextHelper.disposeSession(sessionId)
  }

  public disposeAllGameSessions(options?: {
    readonly notifyStageListeners?: boolean
  }): Promise<void> {
    return this.gameContextHelper.disposeAll(options)
  }

  private resolveApprovalRisk(options?: ToolConfirmationDecisionOptions): ToolApprovalRiskLevel {
    return options?.approvalRisk === 'low' ? 'low' : 'high'
  }

  private resolveConfirmationRiskScope(
    options?: ToolConfirmationDecisionOptions
  ): Nullable<string> {
    const scope = options?.riskScope?.trim()
    return scope ? scope : null
  }

  private resolveReusableConfirmationKey(
    options?: ToolConfirmationDecisionOptions
  ): Nullable<string> {
    if (options?.requireManualApproval) return null
    if (options?.userActionCards && !isEmpty(options.userActionCards)) return null
    return this.resolveConfirmationRiskScope(options)
  }

  private shouldAutoApproveConfirmation(
    codingSession: ToolCodingSessionApi,
    permissionConfirmationMode: PermissionConfirmationMode,
    unattended: boolean,
    options?: ToolConfirmationDecisionOptions
  ): boolean {
    // 显式要求人工确认（计划执行/浏览器动作/阻塞式用户动作卡等硬门禁）在任何权限模式下都不自动放行，
    // 包括 never-ask。否则「实施此计划？」这类确认会被一律放行，门禁形同虚设。
    if (options?.requireManualApproval) return false

    // 破坏性 shell 命令（rm -rf / git push --force / mkfs / dd 等,riskScope 以 :dangerous 结尾）在
    // 交互式 never-ask 下也强制确认。无人值守的高风险请求已在调用本方法前直接拒绝，不会挂起。
    if (
      !unattended &&
      permissionConfirmationMode === 'never-ask' &&
      this.resolveConfirmationRiskScope(options)?.endsWith(':dangerous')
    )
      return false

    switch (permissionConfirmationMode) {
      case 'never-ask':
        return true
      case 'ask-every-time':
        return false
      default:
        break
    }

    if (this.resolveApprovalRisk(options) === 'low') return true

    const riskScope = this.resolveConfirmationRiskScope(options)
    return isPresent(riskScope) && !!codingSession.hasConfirmedRiskScope?.(riskScope)
  }

  private recordVisibleConfirmationCard(codingSession: ToolCodingSessionApi): void {
    codingSession.recordConfirmationCard?.()
  }

  private recordApprovedRiskScope(
    codingSession: ToolCodingSessionApi,
    options?: ToolConfirmationDecisionOptions
  ): void {
    if (options?.requireManualApproval || isFalse(options?.rememberRiskScope)) return

    const riskScope = this.resolveConfirmationRiskScope(options)
    if (!riskScope) return

    codingSession.grantConfirmedRiskScope?.(riskScope)
  }

  private buildSessionExecutionApi(
    execution: LooseOptional<ToolExecutionApi>,
    codingSession: ToolCodingSessionApi,
    permissionConfirmationMode: PermissionConfirmationMode,
    unattended: boolean
  ): Nullable<ToolExecutionApi> {
    if (!execution) return null

    const pendingConfirmations = new Map<string, Promise<void>>()
    const pendingConfirmationDecisions = new Map<
      string,
      ReturnType<ToolExecutionApi['awaitConfirmationDecision']>
    >()

    // 标准开放模式只自动放行显式低风险和已确认同类风险；其它模式在同一入口调整确认强度。
    return {
      ...execution,
      awaitUserInput: async (question, abortSignal) => {
        if (unattended) {
          throw new AppError(
            'PERMISSION',
            '后台定时任务不能等待用户输入；请在当前上下文内完成或明确报告阻塞原因。'
          )
        }
        return execution.awaitUserInput(question, abortSignal)
      },
      awaitConfirmation: async (message, abortSignal, options) => {
        const unattendedRejection = resolveUnattendedConfirmationRejection(unattended, options)
        if (unattendedRejection) {
          throw new AppError('PERMISSION', unattendedRejection.reason, undefined, {
            riskScope: this.resolveConfirmationRiskScope(options),
          })
        }
        if (
          this.shouldAutoApproveConfirmation(
            codingSession,
            permissionConfirmationMode,
            unattended,
            options
          )
        )
          return

        const reusableKey = this.resolveReusableConfirmationKey(options)
        const pending = reusableKey ? pendingConfirmations.get(reusableKey) : null
        if (pending) return pending

        const confirmation = (async () => {
          try {
            this.recordVisibleConfirmationCard(codingSession)
            await execution.awaitConfirmation(message, abortSignal, options)
            this.recordApprovedRiskScope(codingSession, options)
          } finally {
            if (reusableKey) pendingConfirmations.delete(reusableKey)
          }
        })()
        if (reusableKey) pendingConfirmations.set(reusableKey, confirmation)
        return confirmation
      },
      awaitConfirmationDecision: async (message, abortSignal, options) => {
        const unattendedRejection = resolveUnattendedConfirmationRejection(unattended, options)
        if (unattendedRejection)
          return {
            approved: false,
            message: unattendedRejection.reason,
            autoApproved: false,
          }
        if (
          this.shouldAutoApproveConfirmation(
            codingSession,
            permissionConfirmationMode,
            unattended,
            options
          )
        )
          return {
            approved: true,
            message: null,
            autoApproved: true,
          }

        const reusableKey = this.resolveReusableConfirmationKey(options)
        const pending = reusableKey ? pendingConfirmationDecisions.get(reusableKey) : null
        if (pending) return pending

        const decision = (async () => {
          try {
            this.recordVisibleConfirmationCard(codingSession)
            const result = await execution.awaitConfirmationDecision(message, abortSignal, options)
            if (result.approved) {
              this.recordApprovedRiskScope(codingSession, options)
            }
            return result
          } finally {
            if (reusableKey) pendingConfirmationDecisions.delete(reusableKey)
          }
        })()
        if (reusableKey) pendingConfirmationDecisions.set(reusableKey, decision)
        return decision
      },
    }
  }

  /** 构建完整工具上下文。 */
  public buildToolContext(args: BuildToolContextArgs): ToolContext {
    // Set 化权限和禁用工具，后续过滤时 O(1) 查询。
    const grantedPermissions = new Set<ToolPermission>(args.config.grantedPermissions ?? [])
    const disabledToolNames = new Set(args.disabledToolNames)
    // sessionId 是工作区、浏览器、流式执行与执行记录的共同关联键。
    const sessionId = args.config.sessionId ?? `window:${args.config.windowId ?? 0}`
    const sessionLineage = args.config.sessionLineage
    const browserSessionId = args.config.browserSessionId?.trim() || sessionId
    const locale = args.config.locale ?? 'zh-CN'
    const selectedSkillIds = args.config.selectedSkillIds ?? []
    const skillArguments = args.config.skillArguments?.trim() ?? ''
    const developerContext = args.config.developerContext
    const agentSurfaceId = args.config.agentSurfaceId
    const planningMode = isExecutionModeSelected('plan', args.config.promptFeatures ?? [])
    const proposalMode = isExecutionModeSelected('proposal', args.config.promptFeatures ?? [])
    let runtime: ToolContext['runtime'] | undefined
    const modelSelection = asRecord(args.config.modelSelection)
    if (isNonBlankString(modelSelection?.provider)) {
      runtime = {
        metadata: {
          provider: modelSelection.provider,
          model: isNonBlankString(modelSelection.model) ? modelSelection.model : '',
          apiKey: isNonBlankString(modelSelection.apiKey) ? modelSelection.apiKey : '',
          baseURL: isNonBlankString(modelSelection.baseURL) ? modelSelection.baseURL : '',
        },
      } satisfies ToolContext['runtime']
    }
    const getActiveWorkspaceSpace = () =>
      resolveWorkspaceSpaceKind(args.codingSession.getActiveCapabilityScope())
    // 空间判定单源化（宪章 §2 + 声明式 space）：会话的**声明空间**是空间身份的唯一权威，
    // 绑定语义查 SpaceDescriptor（root|site|none）；运行态信号（站点已绑定/项目根已挂载）只
    // 回答「绑定实体是否就绪」的可用性问题，不再参与身份判定。历史上 `isBrowserModeActive`
    // 是「声明 === Browser ∧ 站点已绑定」的合取——浏览器空间未绑站点的起始页会被判成非
    // browser 身份，浏览器工具整族隐身且无法自举（绑站点本身需要 browser 工具），这就是
    // 「声明空间 vs 运行态推断」双脑分裂的死锁病灶。
    const getActiveSpaceBinding = () => getSpaceDescriptor(getActiveWorkspaceSpace()).binding
    /** 空间身份（暴露层判定）：声明为站点绑定空间即 browser 身份，与站点是否已绑定无关。 */
    const isBrowserModeActive = (): boolean => getActiveSpaceBinding() === 'site'
    /** 运行态可用性：站点是否真的已绑定（驱动页面/站点上下文/快照等浏览器 API 面用）。 */
    const isBrowserSiteBound = (): boolean =>
      isBrowserModeActive() && args.workspaceRootService.isBrowserModeActive(browserSessionId)
    const getBrowserContext = () =>
      args.workspaceRootService.getBrowserSiteContext(browserSessionId)
    /** 运行态可用性：声明为 root 绑定空间且已有活跃项目根（语义与旧合取逐字节一致）。 */
    const hasProjectRoot = (): boolean =>
      getActiveSpaceBinding() === 'root' &&
      args.workspaceRootService.hasActiveProjectRoot(sessionId)
    // 当前空间派生的记忆作用域：project:<root> / site:<origin> / system（惰性读，反映当前浏览/根状态）。
    // space 恒定传声明空间，browserModeActive 只是缺省回退信号——传运行态绑定值保持语义真实。
    const resolveMemoryScope = (): MemoryScopeId =>
      resolveDesktopMemoryScope({
        scope: getActiveWorkspaceSpace(),
        browserModeActive: isBrowserSiteBound(),
        browserSiteUrl: getBrowserContext()?.url,
        activeProjectRoot: args.workspaceRootService.getActiveRootPath(sessionId),
      })
    const execution = this.buildSessionExecutionApi(
      args.execution,
      args.codingSession,
      args.config.permissionConfirmationMode ?? 'standard-open',
      Boolean(args.config.unattended)
    )
    // 审批通道：Desktop 宿主直接复用带确认卡/standard-open 自动放行/破坏性硬门的 execution
    // 机制（行为逐字节不变）；execution 为空的宿主（web 桥/无人值守）得到设计式 deny 端口，
    // 不再靠 `ctx.execution!` 撞 null 事故式拒绝。
    const approval: ApprovalPort = execution ?? defaultDenyApprovalPort
    // 交互会话通道：Desktop 宿主直接复用 execution 的计划/任务/建议读写（行为逐字节不变）；
    // execution 为空的宿主（web 桥/无人值守）得到设计式空降级端口，读计划的工具与提示词组装
    // 不再靠 `ctx.execution!` 撞 null 事故式失败。
    const interaction: InteractionPort = execution ?? defaultUnsupportedInteractionPort
    // 工作区/浏览器 API 分别由专门辅助类负责，避免本类继续膨胀。
    const project = this.projectContextBuilder.buildProject({
      abortSignal: args.abortController.signal,
      approval,
      sessionId,
      codingSession: args.codingSession,
      workspaceRootService: args.workspaceRootService,
      workspaceDomainService: args.workspaceDomainService,
      workspaceKernelRegistry: args.workspaceKernelRegistry,
    })
    const browser = this.browserContextHelper.buildBrowser({
      abortSignal: args.abortController.signal,
      browserActionPolicy: toOptional(args.config.browserActionPolicy),
      browserRuntime: args.browserRuntime,
      browserSessionId,
      projectSessionId: sessionId,
      codingSession: args.codingSession,
      events: args.events,
      execution: toOptional(execution),
      getBrowserContext,
      // 浏览器 API 面（isActive/leaveSite/快照）消费的是「站点已绑定」的运行态可用性，
      // 不是空间身份——行为与旧合取逐字节一致。
      isBrowserModeActive: isBrowserSiteBound,
      workspaceRootService: args.workspaceRootService,
    })
    const system = this.systemContextHelper.buildSystem({
      abortSignal: args.abortController.signal,
      sessionId,
      systemDomainService: args.systemDomainService,
      systemNotificationService: this.systemNotificationService,
      hostSandbox: args.hostSandbox,
      allowBackgroundCommands: !args.config.unattended,
    })
    const office: OfficeHostApi = {
      hasProjectRoot,
      project,
      system: {
        inspectEnvironment: (commands) =>
          args.systemDomainService.inspectEnvironment(sessionId, commands),
        createSystemToolInstallSuggestion: (input) =>
          args.systemDomainService.createSystemToolInstallSuggestion(input),
        runCommand: (command, options, allowDangerous) =>
          args.systemDomainService.runCommand(
            command,
            { ...options, sessionId },
            allowDangerous,
            args.abortController.signal
          ),
      },
    }
    const game = this.gameContextHelper.buildGame({
      abortSignal: args.abortController.signal,
      approval,
      browserActionPolicy: toOptional(args.config.browserActionPolicy),
      browserRuntime: args.browserRuntime,
      sessionId,
      system,
      project,
    })
    const computer = this.computerContextHelper.buildComputer({
      abortSignal: args.abortController.signal,
      computerRuntime: args.computerRuntime,
    })
    // 没有治理检查器时默认放行，便于 solo/测试环境运行。
    const governance = {
      inspectDelegation:
        args.inspectDelegation ??
        (async () => ({
          allowed: true,
          reason: '未配置委派检察官，默认放行。',
          confidence: 0,
          suggestedRoleId: null,
          suggestedToolCategories: [],
          guidance: null,
        })),
    } satisfies ToolContext['governance']
    const knowledge = {
      getDiagnostics: () => args.knowledgeDomainService.getDiagnostics(),
      reindexKnowledge: (options) => args.knowledgeDomainService.reindexKnowledge(options),
      ensureWorkspaceSynced: (workspaceRoot, options) =>
        args.knowledgeDomainService.ensureWorkspaceSynced(workspaceRoot, options),
      searchKnowledge: (query, options) =>
        args.knowledgeDomainService.searchKnowledge(query, options),
    } satisfies ToolContext['knowledge']
    const memory = {
      // 工具只入队 Evidence，不在调用内同步触发 Dream：整理交给后台调度器（受「后台记忆生长」
      // 开关门控）和下一次会话采集的批量续跑，避免 memory:save 绕过开关并阻塞工具调用。
      // 走 captureBatch 而不是 capture，正是为了带上 `consolidate: false`——窄端口只在批量
      // 动词上暴露这个选项，单条 capture 会落回后端默认（树档默认即时整理）。
      captureEvidence: async (input) => {
        const batch = await args.memoryStoreBackend.captureBatch([input], { consolidate: false })
        const evidence = batch.evidence[0]
        if (!evidence) throw new AppError('INTERNAL', '记忆写入未返回证据记录。')
        return { evidence, inserted: batch.insertedCount > 0 }
      },
      recall: (query, options) => args.memoryStoreBackend.recall(query, options),
      getClaim: (claimId) => args.memoryStoreBackend.getItem(claimId),
      getTreeState: () => args.memoryDomainService.getTreeState(),
      getTreeStateAtVersion: (version) => args.memoryDomainService.getTreeStateAtVersion(version),
      verifyTreeIntegrity: () => args.memoryDomainService.verifyTreeIntegrity(),
      getDiagnostics: () => args.memoryDomainService.getDiagnostics(),
      runDream: (options) => args.memoryDomainService.runDream(options),
      forgetClaim: (claimId) => {
        // 归档是可选动词：后端没声明就如实说不支持，不静默当成「已归档」——那会让用户以为
        // 一条记忆退出了召回，其实它还在。
        const backend = args.memoryStoreBackend
        const erase = backend.erase?.bind(backend)
        if (!erase) {
          throw new AppError('VALIDATION', `当前记忆后端不支持归档记忆：${backend.descriptor.id}`)
        }
        return erase(claimId)
      },
      setEvidenceEligibility: (evidenceId, state) =>
        args.memoryDomainService.setEvidenceEligibility(evidenceId, state),
      setSessionEvidenceEligibility: (sessionId, state) =>
        args.memoryDomainService.setSessionEvidenceEligibility(sessionId, state),
    } satisfies ToolContext['memory']
    const getConversationService = () =>
      args.contextRetrievalService ?? this.contextRetrievalService
    const runtimeEvidenceRecords: ChatContextEvidenceRecord[] = []
    const runtimeEvidence = {
      record: (records: readonly ChatContextEvidenceRecord[]) => {
        runtimeEvidenceRecords.push(...records)
      },
      list: () => [...runtimeEvidenceRecords],
    } satisfies ToolContext['runtimeEvidence']
    const getActiveContextWorkspaceRoot = (): Nullable<string> => {
      // root 绑定语义查声明空间 descriptor（宪章 §2 查表化）。
      if (getActiveSpaceBinding() !== 'root') return null

      const rootPath = args.workspaceRootService.getActiveRootPath(sessionId)
      if (!isNonBlankString(rootPath)) return null

      return rootPath.trim()
    }
    const withActiveContextResourceId = <
      TOptions extends ActiveContextListOptions | ActiveContextGovernanceOptions,
    >(
      options: TOptions
    ): TOptions => {
      if (isNonBlankString(options.resourceId)) return options

      const workspaceRoot = getActiveContextWorkspaceRoot()
      if (!workspaceRoot) return options

      return { ...options, resourceId: workspaceRoot } as TOptions
    }
    const withWorkspaceArtifactRoot = (
      input: ActiveContextUpsertInput
    ): ActiveContextUpsertInput => {
      if (input.scope !== 'workspace') return input
      if (isNonBlankString(input.resourceId)) return input

      const workspaceRoot = getActiveContextWorkspaceRoot()
      if (!workspaceRoot) return input

      return { ...input, resourceId: workspaceRoot }
    }
    const activeContext = {
      listActiveContextArtifacts: (options = {}) =>
        this.activeContextStore.listActive(sessionId, withActiveContextResourceId(options)),
      upsertActiveContextArtifact: (input) =>
        this.activeContextStore.upsert(sessionId, withWorkspaceArtifactRoot(input)),
      archiveActiveContextArtifacts: (filter) => this.activeContextStore.archive(sessionId, filter),
      assessActiveContextGovernance: (options = {}) =>
        this.activeContextStore.assessGovernance(sessionId, withActiveContextResourceId(options)),
    } satisfies ToolContext['activeContext']
    const conversation = {
      searchConversationHistory: (input) => {
        const service = getConversationService()
        return service.searchConversationHistory({
          ...input,
          sessionId,
          retrievalScopeId: execution?.executionId ?? sessionId,
          sessionLineage,
        })
      },
      readEvidence: (input) => {
        const service = getConversationService()
        return service.readEvidence({
          ...input,
          sessionId,
          retrievalScopeId: execution?.executionId ?? sessionId,
          sessionLineage,
        })
      },
      readToolPayload: (input) => {
        const service = getConversationService()
        return service.readToolPayload({
          ...input,
          sessionId,
          retrievalScopeId: execution?.executionId ?? sessionId,
          sessionLineage,
        })
      },
      retrieveContextPayload: (input) => {
        const service = getConversationService()
        return service.retrieveContextPayload({
          ...input,
          sessionId,
          retrievalScopeId: execution?.executionId ?? sessionId,
          sessionLineage,
        })
      },
      searchTerminalOutput: (input) => {
        const service = getConversationService()
        return service.searchTerminalOutput({
          ...input,
          sessionId,
          retrievalScopeId: execution?.executionId ?? sessionId,
          sessionLineage,
        })
      },
    } satisfies NonNullable<ToolContext['conversation']>
    let currentVisibleToolNames: string[] = []
    let currentVisibleCanonicalByProvider: Record<string, string> = {}
    let currentVisibleProviderByCanonical: Record<string, string> = {}
    let currentVisibleToolSurfaceProfiles: Record<string, ToolSurfaceProfileId | 'base'> = {}
    let currentVisibleToolRegistrationSignatures: Record<string, string> = {}
    let supportedModelInputModalities: readonly AgentModelInputModality[] = ['text']
    // 单人循环每轮会刷新这两组快照，供工具执行策略做工具表面 schema 选择。
    const getCurrentVisibleToolNames = () => [...currentVisibleToolNames]
    const setCurrentVisibleToolNames = (toolNames: string[]) => {
      currentVisibleToolNames = [...toolNames]
      const visible = new Set(currentVisibleToolNames)
      currentVisibleToolRegistrationSignatures = Object.fromEntries(
        Object.entries(currentVisibleToolRegistrationSignatures).filter(([toolName]) =>
          visible.has(toolName)
        )
      )
    }
    const resolveCurrentVisibleCanonicalToolName = (providerToolName: string) =>
      toNullable(currentVisibleCanonicalByProvider[providerToolName])
    const resolveKnownCanonicalToolName = (providerToolName: string) =>
      this.toolRegistry.resolveKnownCanonicalToolName(providerToolName)
    const getCurrentVisibleProviderToolName = (canonicalToolName: string) =>
      toNullable(currentVisibleProviderByCanonical[canonicalToolName])
    const getCurrentVisibleToolTransportNames = () => ({ ...currentVisibleProviderByCanonical })
    const setCurrentVisibleToolTransportNames = (canonicalToProvider: Record<string, string>) => {
      currentVisibleProviderByCanonical = { ...canonicalToProvider }
      currentVisibleCanonicalByProvider = Object.fromEntries(
        Object.entries(canonicalToProvider).map(([canonicalName, providerName]) => [
          providerName,
          canonicalName,
        ])
      )
    }
    const getCurrentVisibleToolRegistrationSignature = (toolName: string) =>
      toNullable(currentVisibleToolRegistrationSignatures[toolName])
    const setCurrentVisibleToolRegistrationSignatures = (signatures: Record<string, string>) => {
      currentVisibleToolRegistrationSignatures = { ...signatures }
    }
    const getCurrentVisibleToolSurfaceProfile = (toolName: string) =>
      toNullable(currentVisibleToolSurfaceProfiles[toolName])
    const setCurrentVisibleToolSurfaceProfiles = (
      profiles: Record<string, ToolSurfaceProfileId | 'base'>
    ) => {
      currentVisibleToolSurfaceProfiles = { ...profiles }
    }
    const getSupportedModelInputModalities = () => [...supportedModelInputModalities]
    const setSupportedModelInputModalities = (
      modalities: readonly AgentModelInputModality[]
    ) => {
      const normalized = [...new Set(modalities)]
      supportedModelInputModalities = isEmpty(normalized) ? ['text'] : normalized
    }
    const listCatalogToolCategories = () =>
      this.toolRegistry.getOverviewWithDisabledTools(args.disabledToolNames)
    const listSystemEnabledToolCategories = () =>
      listCatalogToolCategories()
        .map((entry) => ({
          ...entry,
          tools: entry.tools.filter((tool) => tool.systemEnabled ?? true),
        }))
        .filter((entry) => !isEmpty(entry.tools))
    const role = {
      get id() {
        return args.roleState.getResolution().id
      },
      get label() {
        return args.roleState.getResolution().label
      },
      get description() {
        return args.roleState.getResolution().description
      },
      get nextAllowedRoles() {
        return args.roleState.getResolution().nextAllowedRoles
      },
    } satisfies ToolContext['role']
    const getActiveWorkspaceRootForSkills = (): Nullable<string> =>
      args.workspaceRootService.getActiveRootPath(sessionId)
    const getEnabledPromptFeaturesForSkills = () => [
      ...new Set([
        ...(args.config.promptFeatures ?? []),
        ...args.codingSession.getEnabledPromptFeatures(),
      ]),
    ]
    const skills = {
      listRoleSkills: () =>
        this.skillRepository?.listSkillsForRole(
          role.id,
          selectedSkillIds,
          getActiveWorkspaceSpace(),
          getActiveWorkspaceRootForSkills(),
          getEnabledPromptFeaturesForSkills()
        ) ?? [],
      readRoleSkill: (skillId: string) => {
        // 目录式技能资源：skill:<id>/<相对路径>（渐进披露第三层）。
        const [baseSkillId, ...resourceSegments] = skillId.split('/')
        const skill = this.skillRepository?.readSkillForRole(
          role.id,
          baseSkillId ?? skillId,
          selectedSkillIds,
          getActiveWorkspaceSpace(),
          getActiveWorkspaceRootForSkills(),
          getEnabledPromptFeaturesForSkills()
        )
        if (!skill) return null

        const {
          markdown,
          skillKind: _skillKind,
          autoInjectPromptFeatures: _autoInjectPromptFeatures,
          capabilityScopes: _capabilityScopes,
          resourcePaths,
          ...descriptor
        } = skill

        if (resourceSegments.length > 0) {
          const resourcePath = resourceSegments.join('/')
          // 只允许读取已枚举的资源（天然防目录穿越）。
          if (!resourcePaths?.includes(resourcePath)) return null
          const resourceContent = this.skillRepository?.readSkillResource(skill, resourcePath)
          if (!resourceContent) return null
          return { descriptor: { ...descriptor, id: skillId }, markdown: resourceContent }
        }

        // $ARGUMENTS 参数化：正文占位符替换为选中技能时的用户消息文本；
        // 未选中/无参数时给出确定性的兜底指引，避免占位符原样漏给模型。
        let servedMarkdown = markdown.includes('$ARGUMENTS')
          ? markdown.replaceAll(
              '$ARGUMENTS',
              skillArguments || '（未提供显式参数，以用户本次请求原文为准）'
            )
          : markdown
        // 目录式技能：正文末尾附捆绑资源清单，模型按需二跳读取。
        if (resourcePaths?.length) {
          servedMarkdown += [
            '\n\n## 本技能的捆绑资源（按需读取，不要臆测内容）',
            ...resourcePaths.map(
              (rel) => `- tooling:read({ ids: ["skill:${skill.id}/${rel}"], detail: "full" })`
            ),
          ].join('\n')
        }
        return { descriptor, markdown: servedMarkdown }
      },
      isSkillSelected: (skillId: string) => selectedSkillIds.includes(skillId.trim()),
    } satisfies ToolContext['skills']
    const buildContextShell = (
      listTools: ToolContext['listTools'],
      listToolCategories: ToolContext['listToolCategories'],
      optionalApis: {
        listCapabilityPages?: NonNullable<ToolContext['listCapabilityPages']>
        describeToolInputSchema?: NonNullable<ToolContext['describeToolInputSchema']>
      } = {}
    ): ToolContext => ({
      abortSignal: args.abortController.signal,
      log: Log.tag('Agent'),
      capabilityPorts: args.capabilityPorts,
      windowId: args.config.windowId ?? 0,
      sessionId,
      get memoryScope() {
        return resolveMemoryScope()
      },
      sessionLineage,
      locale,
      selectedSkillIds,
      developerContext,
      agentSurfaceId,
      runtime,
      grantedPermissions,
      planningMode,
      proposalMode,
      hasProjectRoot,
      isBrowserModeActive,
      isToolSystemEnabled: (toolName) => !disabledToolNames.has(toolName),
      codingSession: args.codingSession,
      memory,
      knowledge,
      skills,
      project,
      development: desktopDevelopmentToolApi,
      office,
      workspaceSandbox: args.workspaceSandbox,
      hostSandbox: args.hostSandbox,
      browser,
      game,
      system,
      scheduling: this.schedulingApi,
      computer,
      governance,
      activeContext,
      conversation,
      contextPayloadStore: this.contextPayloadStore,
      role,
      approval,
      interaction,
      execution,
      evidenceLedger: args.sessionContext?.evidenceLedger,
      runtimeEvidence,
      listTools,
      listToolCategories,
      ...optionalApis,
      getEnabledToolCategories: () => args.codingSession.getEnabledToolCategories(),
      getCurrentVisibleToolNames,
      setCurrentVisibleToolNames,
      resolveCurrentVisibleCanonicalToolName,
      resolveKnownCanonicalToolName,
      getCurrentVisibleProviderToolName,
      getCurrentVisibleToolTransportNames,
      setCurrentVisibleToolTransportNames,
      getCurrentVisibleToolRegistrationSignature,
      setCurrentVisibleToolRegistrationSignatures,
      getCurrentVisibleToolSurfaceProfile,
      setCurrentVisibleToolSurfaceProfiles,
      getSupportedModelInputModalities,
      setSupportedModelInputModalities,
      query: args.query,
      dispatchSubAgent: args.dispatchSubAgent,
      runAgentWorkflow: args.runAgentWorkflow,
      readBackgroundJobOutput: args.readBackgroundJobOutput,
      waitBackgroundJobs: args.waitBackgroundJobs,
      cancelBackgroundJob: args.cancelBackgroundJob,
      requestToolCategoryAccess: undefined,
    })

    // 列出工具/分类需要工具上下文做可见性判断；
    // 这里构造一个不递归调用 listTools 的查找用上下文。
    const createLookupContext = (): ToolContext =>
      buildContextShell(
        () => [],
        () => []
      )

    // 返回给工具执行的正式上下文。
    return buildContextShell(
      (scope: ToolAvailabilityScope = 'enabled') =>
        scope === 'catalog'
          ? listCatalogToolCategories().flatMap((entry) => entry.tools)
          : scope === 'system-enabled'
            ? listSystemEnabledToolCategories().flatMap((entry) => entry.tools)
            : this.toolRegistry.listAvailable(
                createLookupContext(),
                optionalWhen(!(scope === 'all'), args.roleState.getAllowedToolNames()),
                scope
              ),
      (scope: ToolAvailabilityScope = 'enabled') =>
        scope === 'catalog'
          ? listCatalogToolCategories()
          : scope === 'system-enabled'
            ? listSystemEnabledToolCategories()
            : this.toolRegistry.listCategories(
                createLookupContext(),
                optionalWhen(!(scope === 'all'), args.roleState.getAllowedToolNames()),
                scope
              ),
      {
        listCapabilityPages: () =>
          this.toolRegistry.listCapabilityPages(
            createLookupContext(),
            args.roleState.getAllowedToolNames()
          ),
        describeToolInputSchema: (toolName: string) =>
          this.toolRegistry.describeToolInputSchema(createLookupContext(), toolName),
      }
    )
  }
}

export type { BuildToolContextArgs, CodingContextSignals }
export { ToolContextBuilder }
