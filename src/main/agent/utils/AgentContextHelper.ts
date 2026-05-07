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
  ToolBrowserApi,
  ToolBrowserRuntimeApi,
  ToolCodingSessionApi,
  ToolExecutionApi,
  ToolPermission,
  ToolWorkspaceApi,
} from '../../tools/ToolTypes'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import { WorkspaceToolCategories } from '../../tools/ToolCatalog'
import { getToolNamesForCategories } from '../../tools/ToolCollections'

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
  constructor(private readonly toolRegistry: ToolRegistry) {}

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
    const buildWorkspaceAuthorizationDecision = (input: {
      approved: boolean
      rootPath: string
      switched: boolean
      alreadyAuthorized: boolean
      rejectionMessage?: string | null
      message: string
    }) => ({
      approved: input.approved,
      rootPath: input.rootPath,
      switched: input.switched,
      alreadyAuthorized: input.alreadyAuthorized,
      rejectionMessage: input.rejectionMessage ?? null,
      message: input.message,
    })
    const formatWorkspaceSwitchMessage = (rootPath: string, reason: string): string =>
      [
        '工作区授权请求',
        '类型：切换工作区',
        `目标工作区：${rootPath}`,
        `原因：${reason}`,
        '同意后，本会话内再次切换到该工作区不再重复询问。',
        '拒绝时可以填写原因；留空时模型会自行决定追问、结束或跳过。',
      ].join('\n')
    const formatWorkspaceMutationMessage = (input: {
      rootPath: string
      operation: string
      targetPath?: string | null
      needsSwitch: boolean
      usesExplicitCwd: boolean
    }): string =>
      [
        '工作区授权请求',
        input.needsSwitch ? '类型：切换并编辑工作区' : '类型：编辑工作区',
        `目标工作区：${input.rootPath}`,
        `操作：${input.operation}`,
        input.targetPath ? `目标路径：${input.targetPath}` : null,
        input.usesExplicitCwd && !input.needsSwitch
          ? '本次会通过显式 cwd 在目标工作区执行，不改变当前激活工作区。'
          : null,
        '同意后，本会话内对该工作区的编辑授权持续有效。',
        '拒绝时可以填写原因；留空时模型会自行决定追问、结束或跳过。',
      ]
        .filter((line): line is string => !!line)
        .join('\n')
    const prepareWorkspaceSwitch: ToolWorkspaceApi['prepareWorkspaceSwitch'] = async (
      path,
      reason
    ) => {
      const rootPath = args.workspaceRootService.resolveWorkspaceRootPath(sessionId, path)
      const wasActive = args.workspaceRootService.getActiveRootPath(sessionId) === rootPath
      const alreadyAuthorized = args.workspaceRootService.hasWorkspaceSwitchAuthorization(
        sessionId,
        rootPath
      )

      if (!alreadyAuthorized && !autoApproveHighImpactActions) {
        if (!execution) {
          throw new AppError('PERMISSION', '切换非 session 工作区需要用户确认。')
        }

        const decision = await execution.awaitConfirmationDecision(
          formatWorkspaceSwitchMessage(rootPath, reason),
          args.abortController.signal
        )

        if (!decision.approved) {
          return buildWorkspaceAuthorizationDecision({
            approved: false,
            rootPath,
            switched: false,
            alreadyAuthorized: false,
            rejectionMessage: decision.message,
            message: decision.message?.trim()
              ? `用户拒绝切换工作区，并说明：${decision.message.trim()}`
              : '用户拒绝切换工作区，且没有提供原因。',
          })
        }
      }

      if (!alreadyAuthorized) {
        args.workspaceRootService.grantWorkspaceSwitchAuthorization(sessionId, rootPath)
      }

      args.workspaceRootService.setActiveRoot(sessionId, rootPath)
      return buildWorkspaceAuthorizationDecision({
        approved: true,
        rootPath,
        switched: !wasActive,
        alreadyAuthorized,
        message: alreadyAuthorized ? '该工作区切换已在本会话内授权。' : '工作区切换已授权并生效。',
      })
    }
    const prepareMutationWorkspace: ToolWorkspaceApi['prepareMutationWorkspace'] = async ({
      cwd,
      operation,
      targetPath,
      activate,
    }) => {
      const usesExplicitCwd = !!cwd?.trim()
      const shouldActivateRoot = activate ?? !usesExplicitCwd
      const rootPath = args.workspaceRootService.resolveWorkspaceAuthorizationRootPath(
        sessionId,
        cwd
      )
      const wasActive = args.workspaceRootService.getActiveRootPath(sessionId) === rootPath
      const needsSwitch = shouldActivateRoot && !wasActive
      const hasSwitchAuthorization = args.workspaceRootService.hasWorkspaceSwitchAuthorization(
        sessionId,
        rootPath
      )
      const hasMutationAuthorization = args.workspaceRootService.hasWorkspaceMutationAuthorization(
        sessionId,
        rootPath
      )
      const alreadyAuthorized =
        hasMutationAuthorization && (!shouldActivateRoot || hasSwitchAuthorization)

      if (!alreadyAuthorized && !autoApproveHighImpactActions) {
        if (!execution) {
          throw new AppError('PERMISSION', '编辑非 session 工作区需要用户确认。')
        }

        const decision = await execution.awaitConfirmationDecision(
          formatWorkspaceMutationMessage({
            rootPath,
            operation,
            targetPath,
            needsSwitch,
            usesExplicitCwd,
          }),
          args.abortController.signal
        )

        if (!decision.approved) {
          return buildWorkspaceAuthorizationDecision({
            approved: false,
            rootPath,
            switched: false,
            alreadyAuthorized: false,
            rejectionMessage: decision.message,
            message: decision.message?.trim()
              ? `用户拒绝编辑工作区，并说明：${decision.message.trim()}`
              : '用户拒绝编辑工作区，且没有提供原因。',
          })
        }
      }

      if (!alreadyAuthorized) {
        if (shouldActivateRoot) {
          args.workspaceRootService.grantWorkspaceSwitchAuthorization(sessionId, rootPath)
        }
        args.workspaceRootService.grantWorkspaceMutationAuthorization(sessionId, rootPath)
      }

      if (needsSwitch) {
        args.workspaceRootService.setActiveRoot(sessionId, rootPath)
      }

      return buildWorkspaceAuthorizationDecision({
        approved: true,
        rootPath,
        switched: needsSwitch,
        alreadyAuthorized,
        message: alreadyAuthorized
          ? '该工作区编辑已在本会话内授权。'
          : needsSwitch
            ? '工作区编辑已授权并切换到目标工作区。'
            : usesExplicitCwd
              ? '工作区编辑已授权；本次将通过显式 cwd 执行，不改变当前激活工作区。'
              : '工作区编辑已授权。',
      })
    }
    const workspace: ToolWorkspaceApi = {
      getRootPath: () => args.workspaceDomainService.getRootPath(),
      runInDirectory: (path, action) =>
        args.workspaceRootService.runWithRootOverride(sessionId, path, action),
      prepareWorkspaceSwitch,
      prepareMutationWorkspace,
      listFiles: (options) => args.workspaceDomainService.listFiles(options),
      findFiles: (options) => args.workspaceDomainService.findFiles(options),
      findSymbols: (options) => args.workspaceDomainService.findSymbols(options),
      listExports: (options) => args.workspaceDomainService.listExports(options),
      findReferences: (options) => args.workspaceDomainService.findReferences(options),
      findImports: (options) => args.workspaceDomainService.findImports(options),
      findImporters: (options) => args.workspaceDomainService.findImporters(options),
      analyzeImpact: (options) => args.workspaceDomainService.analyzeImpact(options),
      getProjectInfo: () => args.workspaceDomainService.getProjectInfo(),
      suggestVerification: (options) => args.workspaceDomainService.suggestVerification(options),
      runVerificationPlan: (options) => args.workspaceDomainService.runVerificationPlan(options),
      readFile: (path, startLine, endLine, maxChars) =>
        args.workspaceDomainService.readFile(path, startLine, endLine, maxChars),
      readFiles: (paths, startLine, endLine, maxChars) =>
        args.workspaceDomainService.readFiles(paths, startLine, endLine, maxChars),
      searchInFiles: (options) => args.workspaceDomainService.searchInFiles(options),
      getGitStatus: () => args.workspaceDomainService.getGitStatus(),
      listChangedFiles: () => args.workspaceDomainService.listChangedFiles(),
      getGitDiff: (options) => args.workspaceDomainService.getGitDiff(options),
      writeFile: (path, content, options) =>
        args.workspaceDomainService.writeFile(path, content, options),
      deleteFile: (path) => args.workspaceDomainService.deleteFile(path),
      moveFile: (fromPath, toPath, overwrite) =>
        args.workspaceDomainService.moveFile(fromPath, toPath, overwrite),
      applyPatch: (patch, options) => args.workspaceDomainService.applyPatch(patch, options),
      replaceText: (options) => args.workspaceDomainService.replaceText(options),
      replaceLines: (options) => args.workspaceDomainService.replaceLines(options),
      applyEdits: (options) => args.workspaceDomainService.applyEdits(options),
      runCommand: (command, options, allowDangerous) =>
        args.workspaceDomainService.runCommand(command, options, allowDangerous),
    }
    const browser: ToolBrowserApi = {
      isActive: isBrowserModeActive,
      getContext: getBrowserContext,
      enterSite: async (url) => {
        return args.workspaceRootService.enterBrowserSiteContext(browserSessionId, url)
      },
      leaveSite: async () => {
        await args.browserRuntime?.closeSession(browserSessionId)
        args.workspaceRootService.clearBrowserSiteContext(browserSessionId)
      },
      showPage: () =>
        this.runWithActiveBrowserRuntime(
          args.browserRuntime,
          getBrowserContext(),
          browserSessionId,
          args.abortController.signal,
          (browserContext) =>
            args.browserRuntime!.showPage(
              browserSessionId,
              browserContext,
              args.abortController.signal
            )
        ),
      hidePage: () =>
        this.runWithActiveBrowserRuntime(
          args.browserRuntime,
          getBrowserContext(),
          browserSessionId,
          args.abortController.signal,
          async () => args.browserRuntime!.hideSession(browserSessionId)
        ),
      inspectPage: (options) =>
        this.runWithActiveBrowserRuntime(
          args.browserRuntime,
          getBrowserContext(),
          browserSessionId,
          args.abortController.signal,
          (browserContext) =>
            args.browserRuntime!.inspectPage(
              browserSessionId,
              browserContext,
              options,
              args.abortController.signal
            )
        ),
      captureScreenshot: (options) =>
        this.runWithActiveBrowserRuntime(
          args.browserRuntime,
          getBrowserContext(),
          browserSessionId,
          args.abortController.signal,
          (browserContext) =>
            args.browserRuntime!.captureScreenshot(
              browserSessionId,
              browserContext,
              options,
              args.abortController.signal
            )
        ),
      performTargetAction: (options) =>
        this.runWithActiveBrowserRuntime(
          args.browserRuntime,
          getBrowserContext(),
          browserSessionId,
          args.abortController.signal,
          (browserContext) =>
            args.browserRuntime!.performTargetAction(
              browserSessionId,
              browserContext,
              options,
              args.abortController.signal
            )
        ),
      navigatePage: (options) =>
        this.runWithActiveBrowserRuntime(
          args.browserRuntime,
          getBrowserContext(),
          browserSessionId,
          args.abortController.signal,
          (browserContext) =>
            args.browserRuntime!.navigatePage(
              browserSessionId,
              browserContext,
              options,
              args.abortController.signal
            )
        ),
      scrollPage: (options) =>
        this.runWithActiveBrowserRuntime(
          args.browserRuntime,
          getBrowserContext(),
          browserSessionId,
          args.abortController.signal,
          (browserContext) =>
            args.browserRuntime!.scrollPage(
              browserSessionId,
              browserContext,
              options,
              args.abortController.signal
            )
        ),
      queryElements: (options) =>
        this.runWithActiveBrowserRuntime(
          args.browserRuntime,
          getBrowserContext(),
          browserSessionId,
          args.abortController.signal,
          (browserContext) =>
            args.browserRuntime!.queryElements(
              browserSessionId,
              browserContext,
              options,
              args.abortController.signal
            )
        ),
      getPageDiagnostics: (options) =>
        this.runWithActiveBrowserRuntime(
          args.browserRuntime,
          getBrowserContext(),
          browserSessionId,
          args.abortController.signal,
          (browserContext) =>
            args.browserRuntime!.getPageDiagnostics(
              browserSessionId,
              browserContext,
              options,
              args.abortController.signal
            )
        ),
      typeText: (options) =>
        this.runWithActiveBrowserRuntime(
          args.browserRuntime,
          getBrowserContext(),
          browserSessionId,
          args.abortController.signal,
          (browserContext) =>
            args.browserRuntime!.typeText(
              browserSessionId,
              browserContext,
              options,
              args.abortController.signal
            )
        ),
      pressKey: (options) =>
        this.runWithActiveBrowserRuntime(
          args.browserRuntime,
          getBrowserContext(),
          browserSessionId,
          args.abortController.signal,
          (browserContext) =>
            args.browserRuntime!.pressKey(
              browserSessionId,
              browserContext,
              options,
              args.abortController.signal
            )
        ),
      moveMouse: (options) =>
        this.runWithActiveBrowserRuntime(
          args.browserRuntime,
          getBrowserContext(),
          browserSessionId,
          args.abortController.signal,
          (browserContext) =>
            args.browserRuntime!.moveMouse(
              browserSessionId,
              browserContext,
              options,
              args.abortController.signal
            )
        ),
      clickCoordinates: (options) =>
        this.runWithActiveBrowserRuntime(
          args.browserRuntime,
          getBrowserContext(),
          browserSessionId,
          args.abortController.signal,
          (browserContext) =>
            args.browserRuntime!.clickCoordinates(
              browserSessionId,
              browserContext,
              options,
              args.abortController.signal
            )
        ),
      waitForSelector: (options) =>
        this.runWithActiveBrowserRuntime(
          args.browserRuntime,
          getBrowserContext(),
          browserSessionId,
          args.abortController.signal,
          (browserContext) =>
            args.browserRuntime!.waitForSelector(
              browserSessionId,
              browserContext,
              options,
              args.abortController.signal
            )
        ),
      setViewport: (options) =>
        this.runWithActiveBrowserRuntime(
          args.browserRuntime,
          getBrowserContext(),
          browserSessionId,
          args.abortController.signal,
          (browserContext) =>
            args.browserRuntime!.setViewport(
              browserSessionId,
              browserContext,
              options,
              args.abortController.signal
            )
        ),
      readPageStorage: (options) =>
        this.runWithActiveBrowserRuntime(
          args.browserRuntime,
          getBrowserContext(),
          browserSessionId,
          args.abortController.signal,
          (browserContext) =>
            args.browserRuntime!.readPageStorage(
              browserSessionId,
              browserContext,
              options,
              args.abortController.signal
            )
        ),
      evaluateScript: (options) =>
        this.runWithActiveBrowserRuntime(
          args.browserRuntime,
          getBrowserContext(),
          browserSessionId,
          args.abortController.signal,
          (browserContext) =>
            args.browserRuntime!.evaluateScript(
              browserSessionId,
              browserContext,
              options,
              args.abortController.signal
            )
        ),
      /** B1: 轻量页面状态查询 */
      getPageState: () =>
        this.runWithActiveBrowserRuntime(
          args.browserRuntime,
          getBrowserContext(),
          browserSessionId,
          args.abortController.signal,
          (browserContext) =>
            args.browserRuntime!.getPageState(
              browserSessionId,
              browserContext,
              args.abortController.signal
            )
        ),
      listFiles: (options) =>
        this.runInActiveBrowserWorkspace(args.workspaceRootService, browserSessionId, () =>
          args.workspaceDomainService.listFiles(options)
        ),
      readFile: (path, startLine, endLine, maxChars) =>
        this.runInActiveBrowserWorkspace(args.workspaceRootService, browserSessionId, () =>
          args.workspaceDomainService.readFile(path, startLine, endLine, maxChars)
        ),
      writeFile: (path, content, options) =>
        this.runInActiveBrowserWorkspace(args.workspaceRootService, browserSessionId, () =>
          args.workspaceDomainService.writeFile(path, content, options)
        ),
    }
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

  private async runInActiveBrowserWorkspace<T>(
    workspaceRootService: WorkspaceRootService,
    sessionId: string,
    action: () => Promise<T>
  ): Promise<T> {
    const browserContext = workspaceRootService.getBrowserSiteContext(sessionId)
    if (!browserContext) {
      throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
    }

    return workspaceRootService.runWithBrowserWorkspace(sessionId, browserContext.url, async () =>
      action()
    )
  }

  private async runWithActiveBrowserRuntime<T>(
    browserRuntime: ToolBrowserRuntimeApi | undefined,
    browserContext: ReturnType<ToolBrowserApi['getContext']>,
    sessionId: string,
    abortSignal: AbortSignal,
    action: (browserContext: NonNullable<ReturnType<ToolBrowserApi['getContext']>>) => Promise<T>
  ): Promise<T> {
    if (!browserContext) {
      throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
    }

    if (!browserRuntime) {
      throw new AppError('VALIDATION', '当前运行时没有可用的浏览器页面会话能力。')
    }

    await browserRuntime.openPage(sessionId, browserContext, abortSignal)
    return action(browserContext)
  }
}

export type { BuildToolContextArgs, CodingContextSignals }
export { AgentContextHelper }
