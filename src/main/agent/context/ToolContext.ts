import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { ComputerSidecarManager } from '@velaros/computer-runtime'
import { getToolSpaceCategoriesByScope } from '@velaros/core/constants/toolSpacePolicy'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import {
  GLOBAL_MEMORY_SCOPE,
  type MemoryScopeId,
  resolveActiveMemoryScope,
} from '@velaros/core/memory/memoryScope'
import type {
  ActiveContextGovernanceOptions,
  ActiveContextListOptions,
  ActiveContextUpsertInput,
  ChatContextEvidenceRecord,
  MemoryListOptions,
  MemoryRecord,
  MemorySearchOptions,
  MemorySearchResult,
  PermissionConfirmationMode,
  ToolApprovalRiskLevel,
  ToolCategoryId,
  ToolConfirmationDecisionOptions,
  ToolSurfaceProfileId,
  WorkspaceVerificationPlan,
} from '@velaros/core/types'
import type { ToolAvailabilityScope } from '@velaros/core/types'
import type { KnowledgeSearchResult } from '@velaros/core/types'
import type { KnowledgeDomain, MemoryDomain, MemoryRelevanceReranker } from '@velaros/memory'

import type { ChatContextRetrievalService } from '../../chat/ContextRetrievalService'
import type { ExecutionEventBus } from '../../execution/Events'
import type { ActiveContextStore } from '../../storage/chat/ActiveContextStore'
import { ChatContextPayloadStoreAdapter } from '../../storage/chat/ContextPayloadStoreAdapter'
import type { ChatPayloadStore } from '../../storage/chat/PayloadStore'
import type { SystemDomainService } from '../../system/domain/Service'
import type { SystemNotificationService } from '../../system/notifications/SystemNotificationService'
import { getToolNamesForCategories } from '../../tools/ToolCollections'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import type {
  AgentConfig,
  DelegationInspectionInput,
  DelegationInspectionResult,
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
  WorkspaceDomainService,
  WorkspaceKernelRegistry,
  WorkspaceRootService,
} from '../../workspace/domain'
import type { AgentRoleResolution } from '../AgentRoleEngine'
import type { AgentSkillRepository } from '../skills'

import { BrowserToolContext, type WorkspaceCrewBrowserLeaseToolGate } from './BrowserTools'
import { ComputerToolContext } from './ComputerTools'
import { SystemToolContext } from './SystemTools'
import { WorkspaceToolContext } from './WorkspaceTools'

const ProjectToolCategoryIds = getToolSpaceCategoriesByScope('project')

interface CodingContextSignals {
  /** 当前工作区根路径。 */
  workspaceRoot: string
  /** 项目级记忆。 */
  projectMemory: Nullable<MemoryRecord>
  /** 任务级记忆。 */
  taskMemory: Nullable<MemoryRecord>
  /** 当前消息中明确提到或已打开的路径。 */
  currentPaths: string[]
  /** 从用户任务中推断出的路径提示。 */
  taskPathHints: string[]
  /** 从项目结构中推断的重要路径。 */
  structuralPaths: string[]
  /** 符号名、函数名、类名等提示。 */
  symbolHints: string[]
  /** 近期相关会话记忆。 */
  recentSessions: MemorySearchResult[]
  /** 普通知识检索结果。 */
  knowledgeHits: KnowledgeSearchResult[]
  /** 代码知识检索结果。 */
  codeKnowledgeHits: KnowledgeSearchResult[]
  /** 建议验证计划。 */
  verificationPlan: Nullable<WorkspaceVerificationPlan>
}

/** 启用相关性重排时，向召回层过取候选的倍数（再由重排器截断回 limit）。 */
const MemorySearchRerankCandidateMultiplier = 3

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
    | 'browserActionPolicy'
    | 'permissionConfirmationMode'
    | 'unattended'
    | 'workspaceSandboxEnabled'
    | 'promptFeatures'
    | 'space'
    | 'memoryFolderSessionIds'
  > &
    Partial<Pick<AgentConfig, 'provider' | 'model' | 'apiKey' | 'baseURL'>> & {
      browserSessionId?: LooseOptional<string>
    }
  /** 代码会话追踪器。 */
  codingSession: ToolCodingSessionApi
  /** 角色状态延迟读取器，允许工具上下文看到最新角色解析。 */
  roleState: {
    getAllowedToolNames: () => string[]
    getEnabledToolCategories: () => ToolCategoryId[]
    getResolution: () => AgentRoleResolution
  }
  /** 记忆领域服务。 */
  memoryDomainService: MemoryDomain
  /** 知识领域服务。 */
  knowledgeDomainService: KnowledgeDomain
  /** 系统设置里禁用的工具名。 */
  disabledToolNames: string[]
  /** 系统领域服务。 */
  systemDomainService: SystemDomainService
  /** 工作区根上下文服务。 */
  workspaceRootService: WorkspaceRootService
  /** 工作区领域服务。 */
  workspaceDomainService: WorkspaceDomainService
  /** 工作区内核实例注册表。 */
  workspaceKernelRegistry: WorkspaceKernelRegistry
  /** 当前任务级 workspace sandbox scope；仅宿主内部使用。 */
  workspaceSandbox?: ToolContext['workspaceSandbox']
  /** 当前任务级 host execution sandbox scope；仅宿主内部使用。 */
  hostSandbox?: ToolContext['hostSandbox']
  /** 浏览器运行时；没有时浏览器工具会不可用或报错。 */
  browserRuntime?: ToolBrowserRuntimeApi
  /** Crew browser lane 的资源仲裁入口；普通主执行不注入。 */
  workspaceCrewBrowserLease?: WorkspaceCrewBrowserLeaseToolGate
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
  /** 多工作区 Crew 运行时控制入口。 */
  workspaceCrew?: ToolContext['workspaceCrew']
  /** 读取当前会话拥有的内核后台 job 输出。 */
  readBackgroundJobOutput?: ToolContext['readBackgroundJobOutput']
  /** 等待当前会话拥有的内核后台 job。 */
  waitBackgroundJobs?: ToolContext['waitBackgroundJobs']
  /** 取消当前会话拥有的内核后台 job。 */
  cancelBackgroundJob?: ToolContext['cancelBackgroundJob']
  /** 已压缩会话上下文的按需检索服务。 */
  contextRetrievalService?: ChatContextRetrievalService
  /** Context OS runtime evidence ledger，供 LoopHistory rehydration。 */
  sessionContext?: {
    evidenceLedger?: readonly ChatContextEvidenceRecord[]
    contextViewActive?: boolean
  }
}

/**
 * 智能体工具上下文构建器。
 *
 * 把领域服务、权限配置、会话/根目录状态、角色状态包装成 ToolContext，
 * 让工具只依赖一个上下文对象，不直接碰主进程全局服务。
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
    /** 记忆相关性重排器；未注入时记忆搜索保持纯向量/文本召回顺序。 */
    private readonly memoryRelevanceReranker?: MemoryRelevanceReranker,
    /** 技能仓库；未注入时技能按需读取能力为空，保持测试/轻量运行时兼容。 */
    private readonly skillRepository?: AgentSkillRepository,
    /** 工作区工具上下文构建辅助。 */
    private readonly workspaceContextHelper = new WorkspaceToolContext(),
    /** 浏览器工具上下文构建辅助。 */
    private readonly browserContextHelper = new BrowserToolContext(),
    /** 桌面控制工具上下文构建辅助。 */
    private readonly computerContextHelper = new ComputerToolContext(),
    /** 系统工具上下文构建辅助。 */
    private readonly systemContextHelper = new SystemToolContext(),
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

  private resolveApprovalRisk(options?: ToolConfirmationDecisionOptions): ToolApprovalRiskLevel {
    return options?.approvalRisk === 'low' ? 'low' : 'high'
  }

  private resolveConfirmationRiskScope(options?: ToolConfirmationDecisionOptions): Nullable<string> {
    const scope = options?.riskScope?.trim()
    return scope ? scope : null
  }

  private resolveReusableConfirmationKey(options?: ToolConfirmationDecisionOptions): Nullable<string> {
    if (options?.requireManualApproval) return null
    if (options?.userActionCards && !options.userActionCards.isEmpty) return null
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
    // 交互式 never-ask 下也强制确认——never-ask 是为省日常确认,不该把不可逆破坏也一并零门放行。
    // 无人值守（定时任务,无 UI 应答）豁免:创建定时任务即视为对其自主执行的授权,否则会永久挂起。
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
      awaitConfirmation: async (message, abortSignal, options) => {
        if (this.shouldAutoApproveConfirmation(codingSession, permissionConfirmationMode, unattended, options))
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
        if (this.shouldAutoApproveConfirmation(codingSession, permissionConfirmationMode, unattended, options))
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
    const planningMode = !!args.config.promptFeatures?.includes('plan')
    const proposalMode = !!args.config.promptFeatures?.includes('proposal')
    let runtime: ToolContext['runtime'] | undefined
    if (args.config.provider) {
      runtime = {
        provider: args.config.provider,
        model: args.config.model ?? '',
        apiKey: args.config.apiKey ?? '',
        baseURL: args.config.baseURL ?? '',
      } satisfies ToolContext['runtime']
    }
    const getActiveWorkspaceSpace = () => args.codingSession.getActiveWorkspaceSpace()
    const isBrowserModeActive = (): boolean =>
      getActiveWorkspaceSpace() === WorkspaceSpaceKind.Browser &&
      args.workspaceRootService.isBrowserModeActive(browserSessionId)
    const getBrowserContext = () =>
      args.workspaceRootService.getBrowserSiteContext(browserSessionId)
    const hasWorkspaceRoot = (): boolean =>
      getActiveWorkspaceSpace() === WorkspaceSpaceKind.Project &&
      args.workspaceRootService.hasActiveProjectRoot(sessionId)
    // 记忆管理台（memory-manager 面）是管理透镜：跨所有空间可见、不归属某个 scope 桶。
    const isMemoryManagerSurface = args.config.developerContext === 'memory-manager'
    // 当前空间派生的记忆作用域：project:<root> / site:<origin> / system（惰性读，反映当前浏览/根状态）。
    const resolveMemoryScope = (): MemoryScopeId =>
      resolveActiveMemoryScope({
        space: getActiveWorkspaceSpace(),
        browserModeActive: isBrowserModeActive(),
        browserSiteUrl: getBrowserContext()?.url,
        activeProjectRoot: args.workspaceRootService.getActiveRootPath(sessionId),
      })
    const execution = this.buildSessionExecutionApi(
      args.execution,
      args.codingSession,
      args.config.permissionConfirmationMode ?? 'standard-open',
      args.config.unattended === true
    )
    // 工作区/浏览器 API 分别由专门辅助类负责，避免本类继续膨胀。
    const workspace = this.workspaceContextHelper.buildWorkspace({
      abortSignal: args.abortController.signal,
      execution,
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
      workspaceCrewBrowserLease: args.workspaceCrewBrowserLease,
      projectSessionId: sessionId,
      codingSession: args.codingSession,
      events: args.events,
      execution: toOptional(execution),
      getBrowserContext,
      isBrowserModeActive,
      workspaceRootService: args.workspaceRootService,
    })
    const system = this.systemContextHelper.buildSystem({
      abortSignal: args.abortController.signal,
      sessionId,
      systemDomainService: args.systemDomainService,
      systemNotificationService: this.systemNotificationService,
      codingSession: args.codingSession,
      hostSandbox: args.hostSandbox,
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
    const withMemoryScope = <TOptions extends MemoryListOptions | MemorySearchOptions>(
      options?: TOptions
    ): TOptions | undefined => {
      const scopedOptions = { ...(options ?? {}) } as TOptions
      if (!scopedOptions.sessionLineage && sessionLineage) {
        scopedOptions.sessionLineage = sessionLineage
      }
      if (isMemoryManagerSurface) {
        // 记忆管理台是管理透镜：绑定文件夹时限到本文件夹产出 + 全局；未绑定则跨所有空间可见。
        const folderSessionIds = args.config.memoryFolderSessionIds ?? []
        if (folderSessionIds.length > 0 && !scopedOptions.sourceSessionIds) {
          scopedOptions.sourceSessionIds = folderSessionIds
        }
        return scopedOptions
      }
      // 空间作用域：注入当前空间派生的 scope（Query/SQL 只放行 scope 匹配 + global）。
      if (!isNonBlankString(scopedOptions.scope)) {
        scopedOptions.scope = resolveMemoryScope()
      }
      return scopedOptions
    }
    const reranker = this.memoryRelevanceReranker
    const memory = {
      upsertMemory: (input) => args.memoryDomainService.upsertMemory(input),
      getMemory: (id) => args.memoryDomainService.getMemory(id),
      listMemories: (options) => args.memoryDomainService.listMemories(withMemoryScope(options)),
      searchMemories: async (query, options) => {
        // 无重排器或空查询时，保持原始向量/文本召回，不引入额外模型调用。
        if (!reranker || query.trim().isBlank) return args.memoryDomainService.searchMemories(query, withMemoryScope(options))
        // 有 limit 时过取候选，让重排器在更大候选池里挑选后再截断回 limit。
        const limit = options?.limit
        const searchOptions = isPositiveNumber(limit)
          ? { ...options, limit: limit * MemorySearchRerankCandidateMultiplier }
          : options
        const results = await args.memoryDomainService.searchMemories(
          query,
          withMemoryScope(searchOptions)
        )
        return reranker.rerank(query, results, {
          limit,
          recentTools: args.codingSession.getRecentToolNames?.() ?? [],
          signal: args.abortController.signal,
        })
      },
      setMemoryArchived: (id, archived) => args.memoryDomainService.setMemoryArchived(id, archived),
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
      if (getActiveWorkspaceSpace() !== WorkspaceSpaceKind.Project) return null

      const rootPath = args.workspaceRootService.getActiveRootPath(sessionId)
      if (!isNonBlankString(rootPath)) return null

      return rootPath.trim()
    }
    const withActiveContextWorkspaceRoot = <
      TOptions extends ActiveContextListOptions | ActiveContextGovernanceOptions,
    >(
      options: TOptions
    ): TOptions => {
      if (isNonBlankString(options.workspaceRoot)) return options

      const workspaceRoot = getActiveContextWorkspaceRoot()
      if (!workspaceRoot) return options

      return { ...options, workspaceRoot } as TOptions
    }
    const withWorkspaceArtifactRoot = (input: ActiveContextUpsertInput): ActiveContextUpsertInput => {
      if (input.scope !== 'workspace') return input
      if (isNonBlankString(input.workspaceRoot)) return input

      const workspaceRoot = getActiveContextWorkspaceRoot()
      if (!workspaceRoot) return input

      return { ...input, workspaceRoot }
    }
    const activeContext = {
      listActiveContextArtifacts: (options = {}) =>
        this.activeContextStore.listActive(
          sessionId,
          withActiveContextWorkspaceRoot(options)
        ),
      upsertActiveContextArtifact: (input) =>
        this.activeContextStore.upsert(sessionId, withWorkspaceArtifactRoot(input)),
      archiveActiveContextArtifacts: (filter) => this.activeContextStore.archive(sessionId, filter),
      assessActiveContextGovernance: (options = {}) =>
        this.activeContextStore.assessGovernance(
          sessionId,
          withActiveContextWorkspaceRoot(options)
        ),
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
    let currentVisibleToolSurfaceProfiles: Record<string, ToolSurfaceProfileId | 'base'> = {}
    let currentVisibleToolRegistrationSignatures: Record<string, string> = {}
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
    const listCatalogToolCategories = () =>
      this.toolRegistry.getOverviewWithDisabledTools(args.disabledToolNames)
    const listSystemEnabledToolCategories = () =>
      listCatalogToolCategories()
        .map((entry) => ({
          ...entry,
          tools: entry.tools.filter((tool) => tool.systemEnabled ?? true),
        }))
        .filter((entry) => !entry.tools.isEmpty)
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
    const skills = {
      listRoleSkills: () =>
        this.skillRepository?.listSkillsForRole(
          role.id,
          selectedSkillIds,
          getActiveWorkspaceSpace(),
          getActiveWorkspaceRootForSkills()
        ) ?? [],
      readRoleSkill: (skillId: string) => {
        // 目录式技能资源：skill:<id>/<相对路径>（渐进披露第三层）。
        const [baseSkillId, ...resourceSegments] = skillId.split('/')
        const skill = this.skillRepository?.readSkillForRole(
          role.id,
          baseSkillId ?? skillId,
          selectedSkillIds,
          getActiveWorkspaceSpace(),
          getActiveWorkspaceRootForSkills()
        )
        if (!skill) return null

        const {
          markdown,
          skillKind: _skillKind,
          autoInjectPromptFeatures: _autoInjectPromptFeatures,
          workspaceSpaces: _workspaceSpaces,
          baseDir,
          resourcePaths,
          ...descriptor
        } = skill

        if (resourceSegments.length > 0) {
          const resourcePath = resourceSegments.join('/')
          // 只允许读取已枚举的资源（天然防目录穿越）。
          if (!baseDir || !resourcePaths?.includes(resourcePath)) return null
          try {
            const resourceContent = readFileSync(join(baseDir, resourcePath), 'utf8')
            return { descriptor: { ...descriptor, id: skillId }, markdown: resourceContent }
          } catch {
            return null
          }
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
              (rel) => `- tool_read({ ids: ["skill:${skill.id}/${rel}"], detail: "full" })`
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
      windowId: args.config.windowId ?? 0,
      sessionId,
      get memoryScope() {
        return isMemoryManagerSurface ? GLOBAL_MEMORY_SCOPE : resolveMemoryScope()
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
      hasWorkspaceRoot,
      isBrowserModeActive,
      isToolSystemEnabled: (toolName) => !disabledToolNames.has(toolName),
      codingSession: args.codingSession,
      memory,
      knowledge,
      skills,
      workspace,
      workspaceSandboxEnabled: args.config.workspaceSandboxEnabled,
      workspaceSandbox: args.workspaceSandbox,
      hostSandbox: args.hostSandbox,
      browser,
      system,
      scheduling: this.schedulingApi,
      computer,
      governance,
      activeContext,
      conversation,
      contextPayloadStore: this.contextPayloadStore,
      role,
      execution,
      evidenceLedger: args.sessionContext?.evidenceLedger,
      runtimeEvidence,
      contextViewActive: args.sessionContext?.contextViewActive,
      listTools,
      listToolCategories,
      ...optionalApis,
      getEnabledToolCategories: () => args.codingSession.getEnabledToolCategories(),
      getCurrentVisibleToolNames,
      setCurrentVisibleToolNames,
      getCurrentVisibleToolRegistrationSignature,
      setCurrentVisibleToolRegistrationSignatures,
      getCurrentVisibleToolSurfaceProfile,
      setCurrentVisibleToolSurfaceProfiles,
      query: args.query,
      dispatchSubAgent: args.dispatchSubAgent,
      workspaceCrew: args.workspaceCrew,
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

  /** 判断编码上下文信号是否足够强；足够时才注入预检/策略提醒。 */
  public hasStrongCodingSignals(signals: Nullable<CodingContextSignals>): boolean {
    if (!signals) return false

    return [
      signals.currentPaths,
      signals.taskPathHints,
      signals.structuralPaths,
      signals.symbolHints,
    ].some((items) => items.length)
  }

  /** 根据工具分类解析工具名列表；空分类时返回 undefined 表示不收窄。 */
  public getAllowedToolNames(enabledCategories: ToolCategoryId[]): string[] | undefined {
    return getToolNamesForCategories(enabledCategories)
  }

  /** 当前编码会话是否拥有任一工作区类工具能力。 */
  public hasWorkspaceCategoryAccess(codingSession: ToolCodingSessionApi): boolean {
    return ProjectToolCategoryIds.some((categoryId) =>
      codingSession.hasToolCategoryAccess(categoryId)
    )
  }
}

export type { BuildToolContextArgs, CodingContextSignals }
export { ToolContextBuilder }
export { ToolContextBuilder as AgentContextHelper }
