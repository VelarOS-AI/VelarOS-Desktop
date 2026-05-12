import { AppError } from '@shared/error'
import type {
  AppLocale,
  MemoryRecord,
  SystemPermissionConfig,
  ToolCategoryId,
  WorkspaceVerificationPlan,
} from '@shared/types'
import type { ToolAvailabilityScope } from '@shared/types'
import type { KnowledgeSearchResult } from '@shared/types'
import type { AgentRoleResolution } from '../AgentRoleEngine'
import type { KnowledgeDomainService } from '../../domain/knowledge'
import type { MemoryDomainService } from '../../domain/memory'
import type { SelfIterationDomainService } from '../../domain/selfIteration'
import type { SystemDomainService } from '../../domain/system'
import type { WorkspaceDomainService, WorkspaceRootService } from '../../domain/workspace'
import type {
  AgentConfig,
  SubAgentOptions,
  DelegationInspectionInput,
  DelegationInspectionResult,
  ToolContext,
  ToolBrowserRuntimeApi,
  ToolCodingSessionApi,
  ToolExecutionApi,
  ToolPermission,
} from '../../tools/ToolTypes'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import { WorkspaceToolCategories } from '../../tools/ToolCatalog'
import { getToolNamesForCategories } from '../../tools/ToolCollections'
import { AgentBrowserToolContextHelper } from './AgentBrowserToolContextHelper'
import { AgentWorkspaceToolContextHelper } from './AgentWorkspaceToolContextHelper'

interface CodingContextSignals {
  /** 当前工作区根路径。 */
  workspaceRoot: string
  /** 项目级记忆。 */
  projectMemory: MemoryRecord | null
  /** 任务级记忆。 */
  taskMemory: MemoryRecord | null
  /** 当前消息中明确提到或已打开的路径。 */
  currentPaths: string[]
  /** 从用户任务中推断出的路径提示。 */
  taskPathHints: string[]
  /** 从项目结构中推断的重要路径。 */
  structuralPaths: string[]
  /** 符号名、函数名、类名等提示。 */
  symbolHints: string[]
  /** 近期相关会话记忆。 */
  recentSessions: MemoryRecord[]
  /** 普通知识检索结果。 */
  knowledgeHits: KnowledgeSearchResult[]
  /** 代码知识检索结果。 */
  codeKnowledgeHits: KnowledgeSearchResult[]
  /** 建议验证计划。 */
  verificationPlan: WorkspaceVerificationPlan | null
}

interface BuildToolContextArgs {
  /** 本次执行的 abort controller。 */
  abortController: AbortController
  /** Agent 配置中与工具上下文相关的字段。 */
  config: Pick<
    AgentConfig,
    | 'grantedPermissions'
    | 'windowId'
    | 'sessionId'
    | 'locale'
    | 'selectedSkillIds'
    | 'developerContext'
  > & {
    browserSessionId?: string | null
  }
  /** 系统权限配置。 */
  permissions: SystemPermissionConfig
  /** 代码会话追踪器。 */
  codingSession: ToolCodingSessionApi
  /** 角色状态延迟读取器，允许工具上下文看到最新角色解析。 */
  roleState: {
    getAllowedToolNames: () => string[]
    getEnabledToolCategories: () => ToolCategoryId[]
    getResolution: () => AgentRoleResolution
  }
  /** 记忆领域服务。 */
  memoryDomainService: MemoryDomainService
  /** 知识领域服务。 */
  knowledgeDomainService: KnowledgeDomainService
  /** 自迭代领域服务；部分运行时可选。 */
  selfIterationDomainService?: SelfIterationDomainService
  /** 系统设置里禁用的工具名。 */
  disabledToolNames: string[]
  /** 系统领域服务。 */
  systemDomainService: SystemDomainService
  /** 工作区根上下文服务。 */
  workspaceRootService: WorkspaceRootService
  /** 工作区领域服务。 */
  workspaceDomainService: WorkspaceDomainService
  /** @velaros/workspace kernel 实例注册表。 */
  workspaceKernelRegistry: import('../../domain/workspace').WorkspaceKernelRegistry
  /** 浏览器 runtime；没有时浏览器工具会不可用或报错。 */
  browserRuntime?: ToolBrowserRuntimeApi
  /** 执行 API，用于确认/输入/计划/任务。 */
  execution?: ToolExecutionApi | null
  /** 委派治理检查器。 */
  inspectDelegation?: (input: DelegationInspectionInput) => Promise<DelegationInspectionResult>
  /** 子 Agent 查询入口。 */
  query: (task: string, opts?: SubAgentOptions) => Promise<string>
}

/**
 * Agent 工具上下文构建器。
 *
 * 它把 domain service、权限配置、session/root 状态、角色状态包装成 ToolContext，
 * 让工具只依赖一个上下文对象，不直接碰主进程全局服务。
 */
class AgentContextHelper {
  constructor(
    /** 工具注册表，用于 listTools/listToolCategories。 */
    private readonly toolRegistry: ToolRegistry,
    /** 工作区工具上下文构建辅助。 */
    private readonly workspaceContextHelper = new AgentWorkspaceToolContextHelper(),
    /** 浏览器工具上下文构建辅助。 */
    private readonly browserContextHelper = new AgentBrowserToolContextHelper()
  ) {}

  /** 构建完整 ToolContext。 */
  buildToolContext(args: BuildToolContextArgs): ToolContext {
    // Set 化权限和禁用工具，后续过滤时 O(1) 查询。
    const grantedPermissions = new Set<ToolPermission>(args.config.grantedPermissions ?? [])
    const disabledToolNames = new Set(args.disabledToolNames)
    // sessionId 是工作区、浏览器、stream 和执行记录的共同关联 key。
    const sessionId = args.config.sessionId ?? `window:${args.config.windowId ?? 0}`
    const browserSessionId = args.config.browserSessionId?.trim() || sessionId
    const locale = args.config.locale ?? ('zh-CN' as AppLocale)
    const selectedSkillIds = args.config.selectedSkillIds ?? []
    const developerContext = args.config.developerContext ?? null
    const isBrowserModeActive = (): boolean =>
      args.workspaceRootService.isBrowserModeActive(browserSessionId)
    const getBrowserContext = () =>
      args.workspaceRootService.getBrowserSiteContext(browserSessionId)
    const hasWorkspaceRoot = (): boolean =>
      !!args.systemDomainService.getOverview(sessionId).activeWorkspaceRoot
    const autoApproveHighImpactActions = args.permissions.allowFullAccess
    // full access 模式下普通确认会自动批准；显式人工确认仍必须等待用户点击。
    const execution: ToolExecutionApi | null =
      args.execution && autoApproveHighImpactActions
        ? {
            ...args.execution,
            awaitConfirmation: async () => undefined,
            awaitConfirmationDecision: async (message, abortSignal, options) =>
              options?.requireManualApproval
                ? args.execution!.awaitConfirmationDecision(message, abortSignal, options)
                : {
                    approved: true,
                    message: null,
                    autoApproved: true,
                  },
          }
        : (args.execution ?? null)
    // workspace/browser API 分别由专门 helper 负责，减少本类继续膨胀。
    const workspace = this.workspaceContextHelper.buildWorkspace({
      abortSignal: args.abortController.signal,
      autoApproveHighImpactActions,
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
      workspaceDomainService: args.workspaceDomainService,
    })
    // system API 是对 SystemDomainService 的 session 绑定包装。
    const system = {
      getOverview: () => args.systemDomainService.getOverview(sessionId),
      inspectEnvironment: (commands?: string[]) =>
        args.systemDomainService.inspectEnvironment(sessionId, commands),
      globalSearch: (options) => args.systemDomainService.globalSearch(sessionId, options),
      getSystemMetrics: () => args.systemDomainService.getSystemMetrics(),
      discoverProjects: (options) => args.systemDomainService.discoverProjects(sessionId, options),
      listRecentProjects: (options) =>
        args.systemDomainService.listRecentProjects(sessionId, options),
      inferActiveProject: (options) =>
        args.systemDomainService.inferActiveProject(sessionId, options),
      getProjectContext: (options) =>
        args.systemDomainService.getProjectContext(sessionId, options),
      readRecentLogs: (options) => args.systemDomainService.readRecentLogs(sessionId, options),
      associateProcessesWithProjects: (options) =>
        args.systemDomainService.associateProcessesWithProjects(sessionId, options),
      summarizeCurrentDevEnvironment: (options) =>
        args.systemDomainService.summarizeCurrentDevEnvironment(sessionId, options),
      diagnoseDevRuntime: (options) =>
        args.systemDomainService.diagnoseDevRuntime(sessionId, options),
      rescanProjectDiscovery: () => args.systemDomainService.rescanProjectDiscovery(sessionId),
      listProcesses: (options) => args.systemDomainService.listProcesses(options),
      listOpenPorts: (options) => args.systemDomainService.listOpenPorts(options),
      listCommandRuns: (options) => args.systemDomainService.listCommandRuns(options),
      listBackgroundTasks: (options) => args.systemDomainService.listBackgroundTasks(options),
      listWorkspaceRoots: () => args.systemDomainService.listWorkspaceRoots(sessionId),
      addWorkspaceRoot: (path: string) =>
        args.systemDomainService.addWorkspaceRoot(sessionId, path),
      removeWorkspaceRoot: (path: string) =>
        args.systemDomainService.removeWorkspaceRoot(sessionId, path),
      setActiveWorkspaceRoot: (path) =>
        args.systemDomainService.setActiveWorkspaceRoot(sessionId, path),
      refreshShellEnvironment: () => args.systemDomainService.refreshShellEnvironment(),
      getSystemToolPromptHints: () => args.systemDomainService.getSystemToolPromptHints(),
      createSystemToolInstallSuggestion: (input) =>
        args.systemDomainService.createSystemToolInstallSuggestion(input),
      installSystemTool: (request) => args.systemDomainService.installSystemTool(request),
      openPath: (path: string) => args.systemDomainService.openPath(path),
      revealPath: (path: string) => args.systemDomainService.revealPath(path),
      openApplication: (application, options) =>
        args.systemDomainService.openApplication(application, options),
      runCommand: (command: string, options, allowDangerous) =>
        args.systemDomainService.runCommand(command, options, allowDangerous),
      canRefreshShellEnvironment: () => true,
      canStartBackgroundCommands: () => true,
    } satisfies ToolContext['system']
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
    // knowledge API 是对 KnowledgeDomainService 的轻量包装。
    const knowledge = {
      getDiagnostics: () => args.knowledgeDomainService.getDiagnostics(),
      reindexKnowledge: (options) => args.knowledgeDomainService.reindexKnowledge(options),
      ensureWorkspaceSynced: (workspaceRoot, options) =>
        args.knowledgeDomainService.ensureWorkspaceSynced(workspaceRoot, options),
      searchKnowledge: (query, options) =>
        args.knowledgeDomainService.searchKnowledge(query, options),
    } satisfies ToolContext['knowledge']
    const requireSelfIterationDomainService = (): SelfIterationDomainService => {
      if (!args.selfIterationDomainService) {
        throw new AppError('VALIDATION', '当前运行时没有可用的分身调度能力。')
      }

      return args.selfIterationDomainService
    }
    // 自迭代当前固定以开发工作区 cwd 作为 target workspaceRoot。
    const getSelfIterationWorkspaceRoot = (): string => process.cwd()
    const selfIteration = {
      getTargetState: () =>
        requireSelfIterationDomainService().getTargetState(getSelfIterationWorkspaceRoot()),
      diagnoseTarget: () =>
        requireSelfIterationDomainService().diagnoseTarget({
          workspaceRoot: getSelfIterationWorkspaceRoot(),
        }),
      startTarget: (request = {}) =>
        requireSelfIterationDomainService().startTarget({
          workspaceRoot: getSelfIterationWorkspaceRoot(),
          ...request,
          useWorktree: request.useWorktree ?? true,
        }),
      stopTarget: (request = {}) =>
        requireSelfIterationDomainService().stopTarget({
          workspaceRoot: getSelfIterationWorkspaceRoot(),
          ...request,
        }),
      inspectTarget: (request = {}) =>
        requireSelfIterationDomainService().inspectTarget({
          workspaceRoot: getSelfIterationWorkspaceRoot(),
          ...request,
        }),
      chatWithTarget: (request) =>
        requireSelfIterationDomainService().chatWithTarget({
          workspaceRoot: getSelfIterationWorkspaceRoot(),
          ...request,
        }),
      promoteTarget: (request = {}) =>
        requireSelfIterationDomainService().promoteTarget({
          workspaceRoot: getSelfIterationWorkspaceRoot(),
          ...request,
        }),
    } satisfies ToolContext['selfIteration']
    // listTools/listCategories 需要一个 ToolContext 来跑可见性判断；
    // 这里构造一个不递归调用 listTools 的 lookup context。
    const createLookupContext = (): ToolContext => ({
      abortSignal: args.abortController.signal,
      log: Log.tag('Agent'),
      windowId: args.config.windowId ?? 0,
      sessionId,
      locale,
      selectedSkillIds,
      developerContext,
      grantedPermissions,
      hasWorkspaceRoot,
      isBrowserModeActive,
      isToolSystemEnabled: (toolName) => !disabledToolNames.has(toolName),
      codingSession: args.codingSession,
      memory: args.memoryDomainService,
      knowledge,
      workspace,
      browser,
      system,
      selfIteration,
      governance,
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
      execution,
      listTools: () => [],
      listToolCategories: () => [],
      getEnabledToolCategories: () => args.codingSession.getEnabledToolCategories(),
      query: args.query,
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
      grantedPermissions,
      hasWorkspaceRoot,
      isBrowserModeActive,
      isToolSystemEnabled: (toolName) => !disabledToolNames.has(toolName),
      codingSession: args.codingSession,
      memory: args.memoryDomainService,
      knowledge,
      workspace,
      browser,
      system,
      selfIteration,
      governance,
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
      execution,
      listTools: (scope: ToolAvailabilityScope = 'enabled') =>
        this.toolRegistry.listAvailable(
          createLookupContext(),
          args.roleState.getAllowedToolNames(),
          scope
        ),
      listToolCategories: (scope: ToolAvailabilityScope = 'enabled') =>
        this.toolRegistry.listCategories(
          createLookupContext(),
          args.roleState.getAllowedToolNames(),
          scope
        ),
      getEnabledToolCategories: () => args.codingSession.getEnabledToolCategories(),
      query: args.query,
    }
  }

  /** 判断代码上下文信号是否足够强，足够时才注入 preflight/strategy 提醒。 */
  hasStrongCodingSignals(signals: CodingContextSignals | null): boolean {
    if (!signals) {
      return false
    }

    return [
      signals.currentPaths,
      signals.taskPathHints,
      signals.structuralPaths,
      signals.symbolHints,
    ].some((items) => items.length)
  }

  /** 根据工具分类解析工具名列表；空分类时返回 undefined 表示不收窄。 */
  getAllowedToolNames(enabledCategories: ToolCategoryId[]): string[] | undefined {
    return getToolNamesForCategories(enabledCategories)
  }

  /** 当前 coding session 是否拥有任一工作区类工具能力。 */
  hasWorkspaceCategoryAccess(codingSession: ToolCodingSessionApi): boolean {
    return WorkspaceToolCategories.some((categoryId) =>
      codingSession.hasToolCategoryAccess(categoryId)
    )
  }
}

export type { BuildToolContextArgs, CodingContextSignals }
export { AgentContextHelper }
