import type { ToolOrchestratorApi } from '@velaros/agent-runtime'
import { WorkspaceToolCategories } from '@velaros/core/constants/toolCategories'
import type { KnowledgeDomain, MemoryDomain } from '@velaros/memory-knowledge'

import { DefaultSessionPermissionApprovalMode } from '@shared/constants/config'
import {
  resolveBrowserControlMode,
  resolveSessionPermissionApprovalMode,
} from '@shared/constants/typedFieldAsserts'
import type {
  MemoryRecord,
  MemorySearchResult,
  SessionPermissionApprovalMode,
  ToolApprovalRiskLevel,
  ToolCategoryId,
  ToolConfirmationDecisionOptions,
  ToolSurfaceProfileId,
  WorkspaceVerificationPlan,
} from '@shared/types'
import type { ToolAvailabilityScope } from '@shared/types'
import type { KnowledgeSearchResult } from '@shared/types'

import type { ChatContextRetrievalService } from '../../chat/ContextRetrievalService'
import type { DevWorkbenchDomainService } from '../../execution/devWorkbench/Domain'
import type { ActiveContextStore } from '../../storage/chat/ActiveContextStore'
import { ChatContextPayloadStoreAdapter } from '../../storage/chat/ContextPayloadStoreAdapter'
import type { ChatPayloadStore } from '../../storage/chat/PayloadStore'
import type { SystemDomainService } from '../../system/domain/Service'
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
} from '../../tools/ToolTypes'
import type {
  WorkspaceDomainService,
  WorkspaceKernelRegistry,
  WorkspaceRootService,
} from '../../workspace/domain'
import type { AgentRoleResolution } from '../AgentRoleEngine'

import { BrowserToolContext } from './BrowserTools'
import { SystemToolContext } from './SystemTools'
import { WorkspaceToolContext } from './WorkspaceTools'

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
    | 'permissionApprovalMode'
    | 'selectedSkillIds'
    | 'developerContext'
    | 'agentSurfaceId'
    | 'browserControlMode'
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
  /** 开发工作台领域服务；部分运行时可选。 */
  devWorkbenchDomainService?: DevWorkbenchDomainService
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
  /** 执行 API，用于确认/输入/计划/任务。 */
  execution?: LooseOptional<ToolExecutionApi>
  /** 单人工作流编排器；MVP 默认不注入，开启时由调用方提供。 */
  orchestrator?: ToolOrchestratorApi
  /** 委派治理检查器。 */
  inspectDelegation?: (input: DelegationInspectionInput) => Promise<DelegationInspectionResult>
  /** 子智能体查询入口。 */
  query: (task: string, opts?: SubAgentOptions) => Promise<string>
  /** 主智能体按需派发子智能体。 */
  dispatchSubAgent?: (input: SubAgentDispatchInput) => Promise<string>
  /** 已压缩会话上下文的按需检索服务。 */
  contextRetrievalService?: ChatContextRetrievalService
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
    /** 会话工作区载荷存储，用于上下文内容寻址与换出。 */
    chatPayloadStore: ChatPayloadStore,
    /** 历史会话/工具载荷的按需检索服务。 */
    private readonly contextRetrievalService: ChatContextRetrievalService,
    /** 工作区工具上下文构建辅助。 */
    private readonly workspaceContextHelper = new WorkspaceToolContext(),
    /** 浏览器工具上下文构建辅助。 */
    private readonly browserContextHelper = new BrowserToolContext(),
    /** 系统工具上下文构建辅助。 */
    private readonly systemContextHelper = new SystemToolContext(),
    private readonly contextPayloadStore = new ChatContextPayloadStoreAdapter(chatPayloadStore)
  ) {}

  private resolveApprovalRisk(options?: ToolConfirmationDecisionOptions): ToolApprovalRiskLevel {
    return options?.approvalRisk === 'high' ? 'high' : 'low'
  }

  private shouldAutoApproveConfirmation(
    mode: SessionPermissionApprovalMode,
    options?: ToolConfirmationDecisionOptions
  ): boolean {
    if (options?.requireManualApproval) return false

    return mode === 'full-access' || this.resolveApprovalRisk(options) === 'low'
  }

  private buildSessionExecutionApi(
    execution: LooseOptional<ToolExecutionApi>,
    mode: SessionPermissionApprovalMode
  ): Nullable<ToolExecutionApi> {
    if (!execution) return null

    // 完全访问模式或低风险操作自动放行；高风险仍走真实确认通道。
    return {
      ...execution,
      awaitConfirmation: async (message, abortSignal, options) => {
        if (this.shouldAutoApproveConfirmation(mode, options)) return

        await execution.awaitConfirmation(message, abortSignal, options)
      },
      awaitConfirmationDecision: async (message, abortSignal, options) =>
        this.shouldAutoApproveConfirmation(mode, options)
          ? {
              approved: true,
              message: null,
              autoApproved: false,
            }
          : execution.awaitConfirmationDecision(message, abortSignal, options),
    }
  }

  /** 构建完整工具上下文。 */
  public buildToolContext(args: BuildToolContextArgs): ToolContext {
    // Set 化权限和禁用工具，后续过滤时 O(1) 查询。
    const grantedPermissions = new Set<ToolPermission>(args.config.grantedPermissions ?? [])
    const disabledToolNames = new Set(args.disabledToolNames)
    // sessionId 是工作区、浏览器、流式执行与执行记录的共同关联键。
    const sessionId = args.config.sessionId ?? `window:${args.config.windowId ?? 0}`
    const browserSessionId = args.config.browserSessionId?.trim() || sessionId
    const locale = args.config.locale ?? 'zh-CN'
    const selectedSkillIds = args.config.selectedSkillIds ?? []
    const developerContext = args.config.developerContext
    const agentSurfaceId = args.config.agentSurfaceId
    const browserControlMode = resolveBrowserControlMode(
      args.config.browserControlMode,
      'code-first',
      'AgentConfig.browserControlMode'
    )
    const permissionApprovalMode = resolveSessionPermissionApprovalMode(
      args.config.permissionApprovalMode,
      DefaultSessionPermissionApprovalMode,
      'AgentConfig.permissionApprovalMode'
    )
    let runtime: ToolContext['runtime'] | undefined
    if (args.config.provider) {
      runtime = {
          provider: args.config.provider,
          model: args.config.model ?? '',
          apiKey: args.config.apiKey ?? '',
          baseURL: args.config.baseURL ?? '',
        } satisfies ToolContext['runtime']
    }
    const isBrowserModeActive = (): boolean =>
      args.workspaceRootService.isBrowserModeActive(browserSessionId)
    const getBrowserContext = () =>
      args.workspaceRootService.getBrowserSiteContext(browserSessionId)
    const hasWorkspaceRoot = (): boolean =>
      args.workspaceRootService.hasActiveProjectRoot(sessionId) && !isBrowserModeActive()
    const execution = this.buildSessionExecutionApi(args.execution, permissionApprovalMode)
    // 工作区/浏览器 API 分别由专门辅助类负责，避免本类继续膨胀。
    const workspace = this.workspaceContextHelper.buildWorkspace({
      abortSignal: args.abortController.signal,
      execution,
      sessionId,
      workspaceRootService: args.workspaceRootService,
      workspaceDomainService: args.workspaceDomainService,
      workspaceKernelRegistry: args.workspaceKernelRegistry,
    })
    const browser = this.browserContextHelper.buildBrowser({
      abortSignal: args.abortController.signal,
      browserRuntime: args.browserRuntime,
      browserSessionId,
      getBrowserContext,
      isBrowserModeActive,
      workspaceRootService: args.workspaceRootService,
    })
    const system = this.systemContextHelper.buildSystem({
      sessionId,
      systemDomainService: args.systemDomainService,
      hostSandbox: args.hostSandbox,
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
    const getConversationService = () =>
      args.contextRetrievalService ?? this.contextRetrievalService
    const activeContext = {
      listActiveContextArtifacts: (options = {}) =>
        this.activeContextStore.listActive(sessionId, options),
      upsertActiveContextArtifact: (input) => this.activeContextStore.upsert(sessionId, input),
      archiveActiveContextArtifacts: (filter) =>
        this.activeContextStore.archive(sessionId, filter),
      assessActiveContextGovernance: (options = {}) =>
        this.activeContextStore.assessGovernance(sessionId, options),
    } satisfies ToolContext['activeContext']
    const conversation = {
      searchConversationHistory: (input) => {
        const service = getConversationService()
        return service.searchConversationHistory({
          ...input,
          sessionId,
          retrievalScopeId: execution?.executionId ?? sessionId,
        })
      },
      readEvidence: (input) => {
        const service = getConversationService()
        return service.readEvidence({
          ...input,
          sessionId,
          retrievalScopeId: execution?.executionId ?? sessionId,
        })
      },
      readToolPayload: (input) => {
        const service = getConversationService()
        return service.readToolPayload({
          ...input,
          sessionId,
          retrievalScopeId: execution?.executionId ?? sessionId,
        })
      },
      retrieveContextPayload: (input) => {
        const service = getConversationService()
        return service.retrieveContextPayload({
          ...input,
          sessionId,
          retrievalScopeId: execution?.executionId ?? sessionId,
        })
      },
      searchTerminalOutput: (input) => {
        const service = getConversationService()
        return service.searchTerminalOutput({
          ...input,
          sessionId,
          retrievalScopeId: execution?.executionId ?? sessionId,
        })
      },
    } satisfies NonNullable<ToolContext['conversation']>
    let currentVisibleToolNames: string[] = []
    let currentVisibleToolSurfaceProfiles: Record<string, ToolSurfaceProfileId | 'base'> = {}
    // 单人循环每轮会刷新这两组快照，供工具执行策略做工具表面 schema 选择。
    const getCurrentVisibleToolNames = () => [...currentVisibleToolNames]
    const setCurrentVisibleToolNames = (toolNames: string[]) => {
      currentVisibleToolNames = [...toolNames]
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

    // 列出工具/分类需要工具上下文做可见性判断；
    // 这里构造一个不递归调用 listTools 的查找用上下文。
    const createLookupContext = (): ToolContext => ({
      abortSignal: args.abortController.signal,
      log: Log.tag('Agent'),
      windowId: args.config.windowId ?? 0,
      sessionId,
      locale,
      selectedSkillIds,
      developerContext,
      agentSurfaceId,
      browserControlMode,
      runtime,
      grantedPermissions,
      hasWorkspaceRoot,
      isBrowserModeActive,
      isToolSystemEnabled: (toolName) => !disabledToolNames.has(toolName),
      codingSession: args.codingSession,
      memory: args.memoryDomainService,
      knowledge,
      workspace,
      workspaceSandbox: args.workspaceSandbox,
      hostSandbox: args.hostSandbox,
      browser,
      system,
      governance,
      activeContext,
      conversation,
      contextPayloadStore: this.contextPayloadStore,
      role: {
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
      },
      orchestrator: args.orchestrator,
      execution,
      listTools: () => [],
      listToolCategories: () => [],
      getEnabledToolCategories: () => args.codingSession.getEnabledToolCategories(),
      getCurrentVisibleToolNames,
      setCurrentVisibleToolNames,
      getCurrentVisibleToolSurfaceProfile,
      setCurrentVisibleToolSurfaceProfiles,
      query: args.query,
      dispatchSubAgent: args.dispatchSubAgent,
      requestToolCategoryAccess: undefined,
    })

    // 返回给工具执行的正式上下文。
    return {
      abortSignal: args.abortController.signal,
      log: Log.tag('Agent'),
      windowId: args.config.windowId ?? 0,
      sessionId,
      locale,
      selectedSkillIds,
      developerContext,
      agentSurfaceId,
      browserControlMode,
      runtime,
      grantedPermissions,
      hasWorkspaceRoot,
      isBrowserModeActive,
      isToolSystemEnabled: (toolName) => !disabledToolNames.has(toolName),
      codingSession: args.codingSession,
      memory: args.memoryDomainService,
      knowledge,
      workspace,
      workspaceSandbox: args.workspaceSandbox,
      hostSandbox: args.hostSandbox,
      browser,
      system,
      governance,
      activeContext,
      conversation,
      contextPayloadStore: this.contextPayloadStore,
      role: {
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
      },
      orchestrator: args.orchestrator,
      execution,
      listTools: (scope: ToolAvailabilityScope = 'enabled') =>
        scope === 'catalog'
          ? listCatalogToolCategories().flatMap((entry) => entry.tools)
          : scope === 'system-enabled'
            ? listSystemEnabledToolCategories().flatMap((entry) => entry.tools)
            : this.toolRegistry.listAvailable(
                createLookupContext(),
                optionalWhen(!(scope === 'all'), (args.roleState.getAllowedToolNames())),
                scope
              ),
      listToolCategories: (scope: ToolAvailabilityScope = 'enabled') =>
        scope === 'catalog'
          ? listCatalogToolCategories()
          : scope === 'system-enabled'
            ? listSystemEnabledToolCategories()
            : this.toolRegistry.listCategories(
                createLookupContext(),
                optionalWhen(!(scope === 'all'), (args.roleState.getAllowedToolNames())),
                scope
              ),
      listCapabilityPages: () => this.toolRegistry.listCapabilityPages(createLookupContext()),
      describeToolInputSchema: (toolName: string) =>
        this.toolRegistry.describeToolInputSchema(createLookupContext(), toolName),
      getEnabledToolCategories: () => args.codingSession.getEnabledToolCategories(),
      getCurrentVisibleToolNames,
      setCurrentVisibleToolNames,
      getCurrentVisibleToolSurfaceProfile,
      setCurrentVisibleToolSurfaceProfiles,
      query: args.query,
      dispatchSubAgent: args.dispatchSubAgent,
      requestToolCategoryAccess: undefined,
    }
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
    return WorkspaceToolCategories.some((categoryId) =>
      codingSession.hasToolCategoryAccess(categoryId)
    )
  }
}

export type { BuildToolContextArgs, CodingContextSignals }
export { ToolContextBuilder }
export { ToolContextBuilder as AgentContextHelper }
