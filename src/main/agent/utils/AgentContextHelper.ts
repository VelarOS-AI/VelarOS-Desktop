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
  workspaceRoot: string
  projectMemory: MemoryRecord | null
  taskMemory: MemoryRecord | null
  currentPaths: string[]
  taskPathHints: string[]
  structuralPaths: string[]
  symbolHints: string[]
  recentSessions: MemoryRecord[]
  knowledgeHits: KnowledgeSearchResult[]
  codeKnowledgeHits: KnowledgeSearchResult[]
  verificationPlan: WorkspaceVerificationPlan | null
}

interface BuildToolContextArgs {
  abortController: AbortController
  config: Pick<
    AgentConfig,
    'grantedPermissions' | 'windowId' | 'sessionId' | 'locale' | 'selectedSkillIds'
  > & {
    browserSessionId?: string | null
  }
  permissions: SystemPermissionConfig
  codingSession: ToolCodingSessionApi
  roleState: {
    getAllowedToolNames: () => string[]
    getEnabledToolCategories: () => ToolCategoryId[]
    getResolution: () => AgentRoleResolution
  }
  memoryDomainService: MemoryDomainService
  knowledgeDomainService: KnowledgeDomainService
  selfIterationDomainService?: SelfIterationDomainService
  disabledToolNames: string[]
  systemDomainService: SystemDomainService
  workspaceRootService: WorkspaceRootService
  workspaceDomainService: WorkspaceDomainService
  browserRuntime?: ToolBrowserRuntimeApi
  execution?: ToolExecutionApi | null
  inspectDelegation?: (input: DelegationInspectionInput) => Promise<DelegationInspectionResult>
  query: (task: string, opts?: SubAgentOptions) => Promise<string>
}

class AgentContextHelper {
  constructor(
    private readonly toolRegistry: ToolRegistry,
    private readonly workspaceContextHelper = new AgentWorkspaceToolContextHelper(),
    private readonly browserContextHelper = new AgentBrowserToolContextHelper(),
  ) {}

  buildToolContext(args: BuildToolContextArgs): ToolContext {
    const grantedPermissions = new Set<ToolPermission>(args.config.grantedPermissions ?? [])
    const disabledToolNames = new Set(args.disabledToolNames)
    const sessionId = args.config.sessionId ?? `window:${args.config.windowId ?? 0}`
    const browserSessionId = args.config.browserSessionId?.trim() || sessionId
    const locale = args.config.locale ?? ('zh-CN' as AppLocale)
    const selectedSkillIds = args.config.selectedSkillIds ?? []
    const isBrowserModeActive = (): boolean =>
      args.workspaceRootService.isBrowserModeActive(browserSessionId)
    const getBrowserContext = () =>
      args.workspaceRootService.getBrowserSiteContext(browserSessionId)
    const hasWorkspaceRoot = (): boolean =>
      !!args.systemDomainService.getOverview(sessionId).activeWorkspaceRoot
    const autoApproveHighImpactActions = args.permissions.allowFullAccess
    const execution: ToolExecutionApi | null =
      args.execution && autoApproveHighImpactActions
        ? {
            ...args.execution,
            awaitConfirmation: async () => undefined,
            awaitConfirmationDecision: async () => ({ approved: true, message: null }),
          }
        : (args.execution ?? null)
    const workspace = this.workspaceContextHelper.buildWorkspace({
      abortSignal: args.abortController.signal,
      autoApproveHighImpactActions,
      execution,
      sessionId,
      workspaceRootService: args.workspaceRootService,
      workspaceDomainService: args.workspaceDomainService,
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
      canRefreshShellEnvironment: () => args.permissions.allowShellEnvironmentRefresh,
      canStartBackgroundCommands: () => args.permissions.allowBackgroundCommandStart,
    } satisfies ToolContext['system']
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
    const requireSelfIterationDomainService = (): SelfIterationDomainService => {
      if (!args.selfIterationDomainService) {
        throw new AppError('VALIDATION', '当前运行时没有可用的分身调度能力。')
      }

      return args.selfIterationDomainService
    }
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
    const createLookupContext = (): ToolContext => ({
      abortSignal: args.abortController.signal,
      log: Log.tag('Agent'),
      windowId: args.config.windowId ?? 0,
      sessionId,
      locale,
      selectedSkillIds,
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

    return {
      abortSignal: args.abortController.signal,
      log: Log.tag('Agent'),
      windowId: args.config.windowId ?? 0,
      sessionId,
      locale,
      selectedSkillIds,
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

  getAllowedToolNames(enabledCategories: ToolCategoryId[]): string[] | undefined {
    return getToolNamesForCategories(enabledCategories)
  }

  hasWorkspaceCategoryAccess(codingSession: ToolCodingSessionApi): boolean {
    return WorkspaceToolCategories.some((categoryId) =>
      codingSession.hasToolCategoryAccess(categoryId)
    )
  }
}

export type { BuildToolContextArgs, CodingContextSignals }
export { AgentContextHelper }
