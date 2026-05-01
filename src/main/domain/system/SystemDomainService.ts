import { existsSync } from 'fs'
import { homedir, release } from 'os'
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'path'
import type {
  SystemProjectDiscoveryConfig,
  SystemActiveProjectInference,
  SystemBackgroundTaskQueryOptions,
  SystemBackgroundTaskRecord,
  SystemCommandResult,
  SystemCommandRunQueryOptions,
  SystemCommandRunRecord,
  SystemDiscoveredProject,
  SystemDevEnvironmentSummary,
  SystemDevEnvironmentSummaryOptions,
  SystemDevRuntimeDiagnosis,
  SystemDevRuntimeDiagnosisOptions,
  SystemGlobalSearchOptions,
  SystemGlobalSearchResult,
  SystemMetricsSnapshot,
  SystemOpenApplicationOptions,
  SystemOpenApplicationResult,
  SystemOpenPathOptions,
  SystemOpenPortInfo,
  SystemOpenPortQueryOptions,
  SystemOpenPathResult,
  SystemProjectDiscoveryOptions,
  SystemProjectContextOptions,
  SystemProjectContextSummary,
  SystemProjectRescanResult,
  SystemProcessInfo,
  SystemProcessProjectAssociation,
  SystemProcessProjectAssociationOptions,
  SystemProcessQueryOptions,
  SystemRecentLogEntry,
  SystemRecentLogQueryOptions,
  SystemRecentProjectEntry,
  SystemRevealPathResult,
  SystemRunCommandOptions,
  SystemEnvironmentCommandAvailability,
  SystemEnvironmentInspection,
  SystemDefaultEditorOption,
  SystemOverview,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
  SystemToolInstallSuggestion,
  SystemToolPromptHint,
  WorkspaceGitFileStatusEntry,
  WorkspaceGitStatusResult,
  WorkspaceRootEntry,
} from '@shared/types'
import { AppError } from '@shared/error'
import type { ConfigStore } from '../../storage/config/ConfigStore'
import type { WorkspaceDomainService, WorkspaceRootService } from '../workspace'
import type { SystemCommandRunner } from '../../storage/system/SystemCommandRunner'
import type { SystemIntegrationRegistry } from '../../storage/system/SystemIntegrationRegistry'
import type { ProjectDiscoveryStore } from '../../storage/system/ProjectDiscoveryStore'
import type { ProjectDiscoveryCandidate } from '../../storage/system/ProjectDiscoveryStore'
import type { SystemMetricsStore } from '../../storage/system/SystemMetricsStore'
import type { SystemLogStore } from '../../storage/system/SystemLogStore'
import type { SystemPortStore } from '../../storage/system/SystemPortStore'
import type { SystemProcessStore } from '../../storage/system/SystemProcessStore'
import type { SystemSearchStore } from '../../storage/system/SystemSearchStore'
import type { ShellEnvironmentService } from '../../storage/core/ShellEnvironmentService'
import type { SystemBackgroundTaskStore } from '../../storage/system/SystemBackgroundTaskStore'
import type { SystemCommandJournalStore } from '../../storage/system/SystemCommandJournalStore'
import type { SystemDefaultEditorStore } from '../../storage/system/SystemDefaultEditorStore'
import { systemToolEnvironmentStore } from '../../storage/system/SystemToolEnvironmentStore'

interface ProjectAnalysisSnapshot {
  discoveredProjects: SystemDiscoveredProject[]
  commandRuns: SystemCommandRunRecord[]
  backgroundTasks: SystemBackgroundTaskRecord[]
  openPorts: SystemOpenPortInfo[] | null
  processes: SystemProcessInfo[] | null
  workspaceRoots: string[]
  gitStatusByRootPath: Map<string, WorkspaceGitStatusResult | null>
  changedFilesByRootPath: Map<string, WorkspaceGitFileStatusEntry[]>
}

interface BuildProjectAnalysisSnapshotOptions {
  discoveryOptions: SystemProjectDiscoveryOptions
  commandRunLimit?: number
  backgroundTaskLimit?: number
  includeOpenPorts?: boolean
  openPortLimit?: number
  processQuery?: SystemProcessQueryOptions | null
}

class SystemDomainService {
  constructor(
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly workspaceDomainService: WorkspaceDomainService,
    private readonly systemIntegrationRegistry: SystemIntegrationRegistry,
    private readonly systemCommandRunner: SystemCommandRunner,
    private readonly systemProcessStore: SystemProcessStore,
    private readonly systemPortStore: SystemPortStore,
    private readonly systemMetricsStore: SystemMetricsStore,
    private readonly projectDiscoveryStore: ProjectDiscoveryStore,
    private readonly systemLogStore: SystemLogStore,
    private readonly systemSearchStore: SystemSearchStore,
    private readonly configStore: ConfigStore,
    private readonly shellEnvironmentService: ShellEnvironmentService,
    private readonly systemBackgroundTaskStore: SystemBackgroundTaskStore,
    private readonly systemCommandJournalStore: SystemCommandJournalStore,
    private readonly systemDefaultEditorStore: SystemDefaultEditorStore
  ) {}

  getOverview(sessionId: string): SystemOverview {
    return {
      providers: this.systemIntegrationRegistry.listDescriptors(),
      workspaceRoots: this.workspaceRootService.listRoots(sessionId),
      activeWorkspaceRoot: this.workspaceRootService.getActiveRootPath(sessionId),
      browserSiteContext: this.workspaceRootService.getBrowserSiteContext(sessionId),
    }
  }

  getDevelopmentWorkspaceRoot(): string | null {
    return process.env.NODE_ENV === 'development' ? process.cwd() : null
  }

  async listDefaultEditors(): Promise<SystemDefaultEditorOption[]> {
    return this.systemDefaultEditorStore.listDefaultEditors()
  }

  listWorkspaceRoots(sessionId: string): WorkspaceRootEntry[] {
    return this.workspaceRootService.listRoots(sessionId)
  }

  addWorkspaceRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
    return this.workspaceRootService.addRoot(sessionId, path)
  }

  removeWorkspaceRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
    return this.workspaceRootService.removeRoot(sessionId, path)
  }

  setActiveWorkspaceRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
    return this.workspaceRootService.setActiveRoot(sessionId, path)
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.workspaceRootService.deleteSession(sessionId)
  }

  async openPath(path: string): Promise<SystemOpenPathResult> {
    const integration = this.systemIntegrationRegistry.getIntegrationFor('open-path')
    if (!integration?.openPath) {
      throw new AppError('PLATFORM', '当前没有可用的路径打开能力')
    }

    const options: SystemOpenPathOptions = {
      editor: this.configStore.getSystemConfig().defaultEditor,
    }

    return integration.openPath(path, options)
  }

  async revealPath(path: string): Promise<SystemRevealPathResult> {
    const integration = this.systemIntegrationRegistry.getIntegrationFor('reveal-path')
    if (!integration?.revealPath) {
      throw new AppError('PLATFORM', '当前没有可用的路径定位能力')
    }

    return integration.revealPath(path)
  }

  async openApplication(
    application: string,
    options?: SystemOpenApplicationOptions
  ): Promise<SystemOpenApplicationResult> {
    const integration = this.systemIntegrationRegistry.getIntegrationFor('open-application')
    if (!integration?.openApplication) {
      throw new AppError('PLATFORM', '当前没有可用的应用启动能力')
    }

    return integration.openApplication(application, options)
  }

  async runCommand(
    command: string,
    options?: SystemRunCommandOptions,
    allowDangerous?: boolean
  ): Promise<SystemCommandResult> {
    return this.systemCommandRunner.runCommand(command, options, allowDangerous)
  }

  async listProcesses(options?: SystemProcessQueryOptions): Promise<SystemProcessInfo[]> {
    return this.systemProcessStore.listProcesses(options)
  }

  async listOpenPorts(options?: SystemOpenPortQueryOptions): Promise<SystemOpenPortInfo[]> {
    return this.systemPortStore.listOpenPorts(options)
  }

  async getSystemMetrics(): Promise<SystemMetricsSnapshot> {
    return this.systemMetricsStore.getSystemMetrics()
  }

  async discoverProjects(
    sessionId: string,
    options?: SystemProjectDiscoveryOptions
  ): Promise<SystemDiscoveredProject[]> {
    const candidates = await this.projectDiscoveryStore.discoverProjects(
      this.resolveDiscoveryOptions(sessionId, options)
    )

    return Promise.all(
      candidates.map((candidate) => this.hydrateDiscoveredProject(sessionId, candidate))
    )
  }

  async rescanProjectDiscovery(sessionId: string): Promise<SystemProjectRescanResult> {
    const discoveryOptions = this.resolveDiscoveryOptions(sessionId, {
      refresh: true,
      limit: 200,
    })
    const projects = await this.discoverProjects(sessionId, discoveryOptions)

    return {
      refreshedAt: Date.now(),
      projectCount: projects.length,
      roots: discoveryOptions.rootPaths ?? [],
      maxDepth: discoveryOptions.maxDepth ?? this.getProjectDiscoveryConfig().maxDepth,
    }
  }

  async listRecentProjects(
    sessionId: string,
    options?: SystemProjectDiscoveryOptions
  ): Promise<SystemRecentProjectEntry[]> {
    const recentProjectLimit = options?.limit ?? 20
    const snapshot = await this.buildProjectAnalysisSnapshot(sessionId, {
      discoveryOptions: {
        ...options,
        limit: Math.min(Math.max(recentProjectLimit * 3, 30), 100),
      },
      commandRunLimit: 200,
      backgroundTaskLimit: 100,
    })

    return (await this.buildRecentProjectsFromSnapshot(sessionId, snapshot)).slice(
      0,
      recentProjectLimit
    )
  }

  async inferActiveProject(
    sessionId: string,
    options?: SystemProjectDiscoveryOptions
  ): Promise<SystemActiveProjectInference> {
    const inferenceLimit = Math.max((options?.limit ?? 5) + 1, 5)
    const snapshot = await this.buildProjectAnalysisSnapshot(sessionId, {
      discoveryOptions: {
        ...options,
        limit: Math.min(Math.max(inferenceLimit * 3, 30), 100),
      },
      commandRunLimit: 200,
      backgroundTaskLimit: 100,
    })

    return this.createActiveProjectInference(
      (await this.buildRecentProjectsFromSnapshot(sessionId, snapshot)).slice(0, inferenceLimit)
    )
  }

  async getProjectContext(
    sessionId: string,
    options: SystemProjectContextOptions = {}
  ): Promise<SystemProjectContextSummary | null> {
    const project = await this.resolveProjectForContext(sessionId, options)
    if (!project) {
      return null
    }

    return this.buildProjectContextFromProject(sessionId, project)
  }

  async readRecentLogs(
    sessionId: string,
    options: SystemRecentLogQueryOptions = {}
  ): Promise<SystemRecentLogEntry[]> {
    const resolvedProjectPath = options.projectPath?.trim()
      ? this.resolveProjectPath(sessionId, options.projectPath)
      : null
    const logs = await this.systemLogStore.readRecentLogs({
      ...options,
      projectPath: undefined,
      limit: resolvedProjectPath
        ? Math.min(Math.max((options.limit ?? 12) * 4, options.limit ?? 12), 50)
        : options.limit,
    })

    const filtered = resolvedProjectPath
      ? logs.filter(
          (entry) =>
            this.isPathWithinProject(resolvedProjectPath, entry.cwd) ||
            this.isPathWithinProject(resolvedProjectPath, entry.projectPath)
        )
      : logs

    return filtered.slice(0, options.limit ?? 12)
  }

  async associateProcessesWithProjects(
    sessionId: string,
    options: SystemProcessProjectAssociationOptions = {}
  ): Promise<SystemProcessProjectAssociation[]> {
    const limit = Math.max(1, Math.min(options.limit ?? 20, 100))
    const snapshot = await this.buildProjectAnalysisSnapshot(sessionId, {
      discoveryOptions: {
        rootPaths: options.rootPaths,
        maxDepth: options.maxDepth,
        limit: Math.min(Math.max(limit * 3, 30), 100),
        excludeNames: options.excludeNames,
        refresh: options.refresh,
      },
      backgroundTaskLimit: Math.min(limit * 4, 100),
      includeOpenPorts: true,
      openPortLimit: Math.min(limit * 6, 100),
      processQuery: {
        limit,
        pid: options.pid,
        name: options.name,
        commandContains: options.commandContains,
        onlyCurrentUser: options.onlyCurrentUser,
        includeCwd: true,
      },
    })

    return this.buildProcessProjectAssociationsFromSnapshot(snapshot, options).slice(0, limit)
  }

  async summarizeCurrentDevEnvironment(
    sessionId: string,
    options: SystemDevEnvironmentSummaryOptions = {}
  ): Promise<SystemDevEnvironmentSummary> {
    const processLimit = Math.max(1, Math.min(options.processLimit ?? 6, 20))
    const portLimit = Math.max(1, Math.min(options.portLimit ?? 10, 30))
    const [systemMetrics, snapshot] = await Promise.all([
      this.systemMetricsStore.getSystemMetrics(),
      this.buildProjectAnalysisSnapshot(sessionId, {
        discoveryOptions: {
          ...options,
          limit: Math.min(Math.max(Math.max((options.limit ?? 12) + 1, 5) * 3, 30), 100),
        },
        commandRunLimit: 50,
        backgroundTaskLimit: 100,
        includeOpenPorts: true,
        openPortLimit: Math.min(Math.max(portLimit * 6, 60), 200),
        processQuery: {
          limit: Math.min(processLimit * 4, 20),
          includeCwd: true,
          onlyCurrentUser: true,
        },
      }),
    ])
    const activeProject = this.createActiveProjectInference(
      (await this.buildRecentProjectsFromSnapshot(sessionId, snapshot)).slice(
        0,
        Math.max((options.limit ?? 12) + 1, 5)
      )
    )
    const projectContext = activeProject.project
      ? await this.buildProjectContextFromProject(sessionId, activeProject.project, snapshot)
      : null
    const runningTasks = projectContext?.runningTasks.length
      ? projectContext.runningTasks
      : snapshot.backgroundTasks.filter((task) => task.status === 'running').slice(0, 10)
    const openPorts = projectContext?.openPorts.length
      ? projectContext.openPorts
      : (snapshot.openPorts ?? []).slice(0, portLimit)
    const recentLogs = await this.readRecentLogs(sessionId, {
      projectPath: projectContext?.project.path,
      limit: options.logLimit ?? 8,
    })
    const relatedProcesses = this.buildProcessProjectAssociationsFromSnapshot(snapshot, {
      ...options,
      limit: projectContext?.project.path ? Math.min(processLimit * 4, 20) : processLimit,
      includeUnmatched: false,
    })
      .filter((association) =>
        projectContext?.project.path
          ? association.project?.path === projectContext.project.path
          : association.project !== null
      )
      .slice(0, processLimit)
    const risks = this.collectEnvironmentRisks(systemMetrics, projectContext, recentLogs)

    return {
      generatedAt: Date.now(),
      headline: this.buildEnvironmentHeadline(
        activeProject,
        projectContext,
        runningTasks,
        openPorts
      ),
      activeProject,
      projectContext,
      systemMetrics,
      relatedProcesses,
      runningTasks,
      openPorts,
      recentLogs,
      risks,
      suggestedNextStep:
        projectContext?.suggestedNextStep ?? risks[0] ?? '建议先查看当前最活跃项目的上下文摘要。',
    }
  }

  async diagnoseDevRuntime(
    sessionId: string,
    options: SystemDevRuntimeDiagnosisOptions = {}
  ): Promise<SystemDevRuntimeDiagnosis> {
    const targetPort = options.port ?? null
    const targetPid = options.pid ?? null
    const explicitProjectPath = options.path?.trim()
      ? this.resolveProjectPath(sessionId, options.path)
      : null

    const [systemMetrics, snapshot] = await Promise.all([
      this.systemMetricsStore.getSystemMetrics(),
      this.buildProjectAnalysisSnapshot(sessionId, {
        discoveryOptions: {
          ...options,
          limit: Math.min(Math.max(Math.max((options.limit ?? 8) + 1, 5) * 3, 30), 100),
        },
        commandRunLimit: 50,
        backgroundTaskLimit: 100,
        includeOpenPorts: true,
        openPortLimit: 120,
        processQuery: {
          limit: 24,
          pid: targetPid ?? undefined,
          includeCwd: true,
          onlyCurrentUser: true,
        },
      }),
    ])
    const activeProject = this.createActiveProjectInference(
      (await this.buildRecentProjectsFromSnapshot(sessionId, snapshot)).slice(
        0,
        Math.max((options.limit ?? 8) + 1, 5)
      )
    )
    const relatedPorts = (snapshot.openPorts ?? []).filter((entry) => {
      if (targetPid !== null && entry.pid === targetPid) {
        return true
      }

      return targetPort !== null ? entry.port === targetPort : false
    })

    const resolvedProjectPath =
      explicitProjectPath ??
      relatedPorts.find((entry) => entry.cwd)?.cwd ??
      activeProject.project?.path ??
      null
    const projectContext = resolvedProjectPath
      ? await this.buildProjectContextFromProject(
          sessionId,
          (await this.resolveProjectForContext(
            sessionId,
            { path: resolvedProjectPath },
            snapshot
          )) ?? null,
          snapshot
        )
      : null
    const relatedProcesses = this.buildProcessProjectAssociationsFromSnapshot(snapshot, {
      ...options,
      pid: targetPid ?? undefined,
      limit: 8,
      includeUnmatched: true,
      onlyCurrentUser: true,
    }).filter((association) => {
      if (targetPid !== null) {
        return association.process.pid === targetPid
      }

      if (projectContext?.project.path) {
        return association.project?.path === projectContext.project.path
      }

      if (targetPort !== null) {
        return association.ports.some((port) => port.port === targetPort)
      }

      return association.project !== null
    })
    const runningTasks = projectContext?.runningTasks.length
      ? projectContext.runningTasks
      : snapshot.backgroundTasks.filter((task) => {
          if (targetPid !== null && task.pid === targetPid) {
            return true
          }

          if (targetPort !== null && task.ports.includes(targetPort)) {
            return true
          }

          return projectContext?.project.path
            ? this.isPathWithinProject(projectContext.project.path, task.cwd)
            : false
        })
    const openPorts = projectContext?.openPorts.length ? projectContext.openPorts : relatedPorts
    const recentLogs = await this.readRecentLogs(sessionId, {
      projectPath: projectContext?.project.path ?? undefined,
      limit: 8,
      onlyErrors: false,
    })
    const risks = this.collectRuntimeDiagnosisRisks(
      systemMetrics,
      projectContext,
      recentLogs,
      runningTasks,
      openPorts,
      targetPort
    )

    return {
      diagnosedAt: Date.now(),
      target: {
        projectPath: projectContext?.project.path ?? resolvedProjectPath,
        pid: targetPid,
        port: targetPort,
      },
      activeProject,
      projectContext,
      relatedProcesses,
      runningTasks,
      openPorts,
      recentLogs,
      systemMetrics,
      risks,
      suggestedNextStep:
        risks[0] ??
        projectContext?.suggestedNextStep ??
        '建议先检查相关端口、后台任务和最近失败命令。',
    }
  }

  listCommandRuns(options?: SystemCommandRunQueryOptions): SystemCommandRunRecord[] {
    return this.systemCommandJournalStore.listCommandRuns(options)
  }

  async listBackgroundTasks(
    options?: SystemBackgroundTaskQueryOptions
  ): Promise<SystemBackgroundTaskRecord[]> {
    return this.systemBackgroundTaskStore.listBackgroundTasks(options)
  }

  async globalSearch(
    sessionId: string,
    options: SystemGlobalSearchOptions
  ): Promise<SystemGlobalSearchResult> {
    const rootPath = this.resolveGlobalSearchRoot(sessionId, options.rootPath)
    return this.systemSearchStore.search({
      ...options,
      rootPath,
    })
  }

  async refreshShellEnvironment(): Promise<SystemShellEnvironmentRefreshResult> {
    const shellEnv = await this.shellEnvironmentService.refreshShellEnv()
    return {
      shell: this.shellEnvironmentService.getShellPath(shellEnv),
      variableCount: Object.keys(shellEnv).length,
      refreshedAt: Date.now(),
    }
  }

  async getSystemToolPromptHints(): Promise<SystemToolPromptHint[]> {
    const shellEnv = await this.shellEnvironmentService.getShellEnv()
    const pathEntries = this.resolvePathEntries(shellEnv)
    const availability = systemToolEnvironmentStore
      .getKnownCommands()
      .map((commandName) => this.inspectCommand(commandName, pathEntries, shellEnv.PATHEXT))

    return systemToolEnvironmentStore.getPromptHints(availability)
  }

  createSystemToolInstallSuggestion(input: {
    command: string
    reason: string
    scope: 'workspace' | 'system'
  }): SystemToolInstallSuggestion | null {
    return systemToolEnvironmentStore.createSuggestionForCommand(input)
  }

  async installSystemTool(request: SystemToolInstallRequest): Promise<SystemToolInstallResult> {
    const suggestion = systemToolEnvironmentStore.getSuggestionById(request.suggestionId)
    if (!suggestion) {
      throw new AppError('VALIDATION', `未知的系统工具安装建议：${request.suggestionId}`)
    }

    if (!suggestion.installCommand) {
      throw new AppError('PLATFORM', `当前平台暂没有 ${suggestion.label} 的自动安装命令。`)
    }

    const commandResult = await this.systemCommandRunner.runCommand(
      suggestion.installCommand,
      {
        timeoutMs: 600_000,
        maxOutputChars: 12_000,
      },
      false
    )

    await this.refreshShellEnvironment()
    const shellEnv = await this.shellEnvironmentService.getShellEnv()
    const pathEntries = this.resolvePathEntries(shellEnv)
    const definition = systemToolEnvironmentStore.findDefinitionByCommand(suggestion.command)
    const availability = definition
      ? (definition.commands
          .map((commandName) => this.inspectCommand(commandName, pathEntries, shellEnv.PATHEXT))
          .find((entry) => entry.available) ?? null)
      : this.inspectCommand(suggestion.command, pathEntries, shellEnv.PATHEXT)
    const installed = !!availability?.available

    if (installed && availability) {
      systemToolEnvironmentStore.recordInstalled(
        suggestion.toolId,
        availability.name,
        availability.path
      )
    } else {
      systemToolEnvironmentStore.recordAvailability(
        suggestion.toolId,
        suggestion.command,
        false,
        null
      )
    }

    return {
      suggestion,
      installCommand: suggestion.installCommand,
      commandResult,
      installed,
      path: availability?.path ?? null,
      message: installed
        ? `${suggestion.label} 已安装并可用。`
        : `${suggestion.label} 安装命令已执行，但当前 shell 仍未找到对应命令。`,
    }
  }

  async inspectEnvironment(
    sessionId: string,
    commands?: string[]
  ): Promise<SystemEnvironmentInspection> {
    const shellEnv = await this.shellEnvironmentService.getShellEnv()
    const shellPath = this.shellEnvironmentService.getShellPath(shellEnv)
    const pathEntries = this.resolvePathEntries(shellEnv)
    const commandTargets = this.resolveInspectableCommands(commands)
    const roots = this.workspaceRootService.listRoots(sessionId)
    const configuredRoots = roots.filter((root) => root.source === 'user')
    const activeRoot = this.workspaceRootService.getActiveRootPath(sessionId)
    const sessionRoot = this.workspaceRootService.getSessionRootPath(sessionId)
    const commandAvailability = commandTargets.map((commandName) =>
      this.inspectCommand(commandName, pathEntries, shellEnv.PATHEXT)
    )

    const availableToolIds = new Set(
      commandAvailability
        .filter((entry) => entry.available)
        .map((entry) => systemToolEnvironmentStore.findDefinitionByCommand(entry.name)?.id)
        .filter((toolId): toolId is string => !!toolId)
    )
    commandAvailability.forEach((entry) => {
      const definition = systemToolEnvironmentStore.findDefinitionByCommand(entry.name)
      if (definition && (entry.available || !availableToolIds.has(definition.id))) {
        systemToolEnvironmentStore.recordAvailability(
          definition.id,
          entry.name,
          entry.available,
          entry.path
        )
      }
    })

    return {
      os: {
        platform: process.platform,
        arch: process.arch,
        release: release(),
        homeDir: homedir(),
      },
      shell: {
        path: shellPath,
        variableCount: Object.keys(shellEnv).length,
        pathEntries,
      },
      workspace: {
        sessionRoot,
        activeRoot,
        configuredRoots,
        activeConfiguredRoot:
          activeRoot && configuredRoots.some((root) => root.path === activeRoot)
            ? activeRoot
            : null,
      },
      commands: commandAvailability,
    }
  }

  private resolveDiscoveryOptions(
    sessionId: string,
    options?: SystemProjectDiscoveryOptions
  ): SystemProjectDiscoveryOptions {
    const projectDiscoveryConfig = this.getProjectDiscoveryConfig()
    const workspaceRoots = this.workspaceRootService
      .listRoots(sessionId)
      .filter((entry) => entry.source === 'user')
      .map((entry) => entry.path)

    return {
      ...options,
      rootPaths: options?.rootPaths?.length
        ? options.rootPaths
        : projectDiscoveryConfig.scanRoots.length
          ? projectDiscoveryConfig.scanRoots
          : workspaceRoots.length
            ? workspaceRoots
            : undefined,
      maxDepth: options?.maxDepth ?? projectDiscoveryConfig.maxDepth,
      excludeNames: options?.excludeNames?.length
        ? options.excludeNames
        : projectDiscoveryConfig.excludeNames,
    }
  }

  private async buildProjectAnalysisSnapshot(
    sessionId: string,
    options: BuildProjectAnalysisSnapshotOptions
  ): Promise<ProjectAnalysisSnapshot> {
    const [discoveredProjects, backgroundTasks, openPorts, processes] = await Promise.all([
      this.discoverProjects(sessionId, options.discoveryOptions),
      this.systemBackgroundTaskStore.listBackgroundTasks({
        limit: options.backgroundTaskLimit ?? 100,
      }),
      options.includeOpenPorts
        ? this.systemPortStore.listOpenPorts({
            includeCwd: true,
            limit: options.openPortLimit ?? 200,
          })
        : Promise.resolve(null),
      options.processQuery
        ? this.systemProcessStore.listProcesses(options.processQuery)
        : Promise.resolve(null),
    ])

    return {
      discoveredProjects,
      commandRuns: this.systemCommandJournalStore.listCommandRuns({
        limit: options.commandRunLimit ?? 200,
      }),
      backgroundTasks,
      openPorts,
      processes,
      workspaceRoots: this.workspaceRootService.listRoots(sessionId).map((entry) => entry.path),
      gitStatusByRootPath: new Map<string, WorkspaceGitStatusResult | null>(),
      changedFilesByRootPath: new Map<string, WorkspaceGitFileStatusEntry[]>(),
    }
  }

  private async buildRecentProjectsFromSnapshot(
    sessionId: string,
    snapshot: ProjectAnalysisSnapshot
  ): Promise<SystemRecentProjectEntry[]> {
    const recentProjects = await Promise.all(
      snapshot.discoveredProjects.map(async (project) =>
        this.createRecentProjectEntry(
          project,
          snapshot.commandRuns,
          snapshot.backgroundTasks,
          snapshot.workspaceRoots,
          await this.getGitStatusForProject(sessionId, project, snapshot)
        )
      )
    )

    return recentProjects.sort(
      (left, right) =>
        right.score - left.score ||
        (right.lastActiveAt ?? 0) - (left.lastActiveAt ?? 0) ||
        left.path.localeCompare(right.path, 'en')
    )
  }

  private createActiveProjectInference(
    recentProjects: SystemRecentProjectEntry[]
  ): SystemActiveProjectInference {
    const project = recentProjects[0] ?? null
    const alternativeProjects = recentProjects.slice(1, 4)
    const confidence = project
      ? Math.max(
          0.1,
          Math.min(
            0.98,
            project.score >= 80
              ? 0.92
              : project.score >= 55
                ? 0.8
                : project.score >= 30
                  ? 0.62
                  : 0.38
          )
        )
      : 0

    return {
      project,
      confidence,
      evidence: project?.evidence ?? [],
      alternatives: alternativeProjects,
    }
  }

  private async buildProjectContextFromProject(
    sessionId: string,
    project: SystemDiscoveredProject | null,
    snapshot?: ProjectAnalysisSnapshot
  ): Promise<SystemProjectContextSummary | null> {
    if (!project) {
      return null
    }

    const openPorts =
      snapshot?.openPorts ??
      (await this.systemPortStore.listOpenPorts({
        includeCwd: true,
        limit: 200,
      }))
    const backgroundTasks =
      snapshot?.backgroundTasks ??
      (await this.systemBackgroundTaskStore.listBackgroundTasks({ limit: 50 }))
    const commandRuns =
      snapshot?.commandRuns ?? this.systemCommandJournalStore.listCommandRuns({ limit: 50 })
    const gitStatus = await this.getGitStatusForProject(sessionId, project, snapshot)
    const changedFiles = await this.getChangedFilesForProject(sessionId, project, snapshot)
    const recentCommandRuns = commandRuns.filter((run) =>
      this.isPathWithinProject(project.path, run.cwd)
    )
    const recentFailedCommandRuns = recentCommandRuns.filter((run) => run.status !== 'passed')
    const relatedTasks = backgroundTasks.filter((task) =>
      this.isPathWithinProject(project.path, task.cwd)
    )
    const relatedPorts = openPorts.filter((port) =>
      this.isPathWithinProject(project.path, port.cwd)
    )

    return {
      project,
      gitStatus,
      changedFiles,
      runningTasks: relatedTasks,
      openPorts: relatedPorts,
      recentCommandRuns,
      recentFailedCommandRuns,
      suggestedNextStep: this.suggestNextProjectStep(
        gitStatus,
        relatedTasks.length,
        relatedPorts.length,
        recentFailedCommandRuns.length
      ),
    }
  }

  private buildProcessProjectAssociationsFromSnapshot(
    snapshot: ProjectAnalysisSnapshot,
    options: SystemProcessProjectAssociationOptions
  ): SystemProcessProjectAssociation[] {
    const limit = Math.max(1, Math.min(options.limit ?? 20, 100))
    const processes = snapshot.processes ?? []
    const openPorts = snapshot.openPorts ?? []

    return processes
      .map((processInfo) =>
        this.createProcessProjectAssociation(
          processInfo,
          snapshot.discoveredProjects,
          openPorts.filter((port) => port.pid === processInfo.pid),
          snapshot.backgroundTasks.filter(
            (task) => task.pid === processInfo.pid || task.cwd === processInfo.cwd
          )
        )
      )
      .filter((association) => options.includeUnmatched || association.project !== null)
      .sort(
        (left, right) =>
          right.confidence - left.confidence ||
          right.ports.length - left.ports.length ||
          right.process.cpuPercent - left.process.cpuPercent ||
          right.process.memoryBytes - left.process.memoryBytes
      )
      .slice(0, limit)
  }

  private async getGitStatusForProject(
    sessionId: string,
    project: SystemDiscoveredProject,
    snapshot?: ProjectAnalysisSnapshot
  ): Promise<WorkspaceGitStatusResult | null> {
    const gitRootPath = this.getGitRootPathForProject(project)
    if (!gitRootPath) {
      return null
    }

    const cache = snapshot?.gitStatusByRootPath
    if (cache?.has(gitRootPath)) {
      return cache.get(gitRootPath) ?? null
    }

    const gitStatus = await this.workspaceRootService.runWithRootOverride(
      sessionId,
      gitRootPath,
      async () => {
        try {
          return await this.workspaceDomainService.getGitStatus()
        } catch {
          return null
        }
      }
    )

    cache?.set(gitRootPath, gitStatus)
    return gitStatus
  }

  private async getChangedFilesForProject(
    sessionId: string,
    project: SystemDiscoveredProject,
    snapshot?: ProjectAnalysisSnapshot
  ): Promise<WorkspaceGitFileStatusEntry[]> {
    const gitRootPath = this.getGitRootPathForProject(project)
    if (!gitRootPath) {
      return []
    }

    const cache = snapshot?.changedFilesByRootPath
    if (cache?.has(gitRootPath)) {
      return cache.get(gitRootPath) ?? []
    }

    const changedFiles = await this.workspaceRootService.runWithRootOverride(
      sessionId,
      gitRootPath,
      async () => {
        try {
          return await this.workspaceDomainService.listChangedFiles()
        } catch {
          return []
        }
      }
    )

    cache?.set(gitRootPath, changedFiles)
    return changedFiles
  }

  private getGitRootPathForProject(
    project: Pick<SystemDiscoveredProject, 'hasGit' | 'repoRoot' | 'path'>
  ): string | null {
    if (!project.hasGit) {
      return null
    }

    return project.repoRoot ?? project.path
  }

  private async hydrateDiscoveredProject(
    sessionId: string,
    candidate: ProjectDiscoveryCandidate
  ): Promise<SystemDiscoveredProject> {
    const projectInfo = await this.workspaceRootService.runWithRootOverride(
      sessionId,
      candidate.path,
      () => this.workspaceDomainService.getProjectInfo()
    )

    return {
      path: candidate.path,
      name: projectInfo.packageName ?? candidate.name,
      projectKinds: projectInfo.projectKinds,
      markers: projectInfo.markers,
      packageManager: projectInfo.packageManager,
      packageName: projectInfo.packageName,
      scripts: projectInfo.scripts,
      hasGit: candidate.hasGit,
      repoRoot: candidate.repoRoot,
      lastModifiedAt: candidate.lastModifiedAt,
      confidence: this.computeDiscoveryConfidence(
        candidate.hasGit,
        projectInfo.projectKinds.length
      ),
    }
  }

  private createRecentProjectEntry(
    project: SystemDiscoveredProject,
    commandRuns: SystemCommandRunRecord[],
    backgroundTasks: SystemBackgroundTaskRecord[],
    workspaceRoots: string[],
    gitStatus: WorkspaceGitStatusResult | null
  ): SystemRecentProjectEntry {
    const evidence: string[] = []
    let score = 0
    let lastActiveAt = project.lastModifiedAt

    const matchedCommandRuns = commandRuns.filter((run) =>
      this.isPathWithinProject(project.path, run.cwd)
    )
    const newestCommandAt = matchedCommandRuns.reduce<number | null>(
      (latest, run) => (latest === null || run.startedAt > latest ? run.startedAt : latest),
      null
    )
    if (newestCommandAt !== null) {
      lastActiveAt =
        lastActiveAt === null ? newestCommandAt : Math.max(lastActiveAt, newestCommandAt)
      const ageMs = Date.now() - newestCommandAt
      if (ageMs <= 30 * 60 * 1000) {
        score += 40
      } else if (ageMs <= 2 * 60 * 60 * 1000) {
        score += 25
      } else if (ageMs <= 24 * 60 * 60 * 1000) {
        score += 10
      }
      evidence.push(`最近命令在该项目目录运行过 ${matchedCommandRuns.length} 次`)
    }

    const matchedTasks = backgroundTasks.filter((task) =>
      this.isPathWithinProject(project.path, task.cwd)
    )
    const runningTaskCount = matchedTasks.filter((task) => task.status === 'running').length
    const latestTaskAt = matchedTasks.reduce<number | null>(
      (latest, task) => (latest === null || task.startedAt > latest ? task.startedAt : latest),
      null
    )
    if (latestTaskAt !== null) {
      lastActiveAt = lastActiveAt === null ? latestTaskAt : Math.max(lastActiveAt, latestTaskAt)
    }
    if (runningTaskCount > 0) {
      score += 35 + Math.min((runningTaskCount - 1) * 5, 10)
      evidence.push(`有 ${runningTaskCount} 个后台任务仍在运行`)
    }

    const matchingWorkspaceRoots = workspaceRoots.filter((rootPath) =>
      this.isPathWithinProject(project.path, rootPath)
    )
    if (matchingWorkspaceRoots.length > 0) {
      score += 20
      evidence.push('当前工作区已关联到该项目')
    }

    if (project.lastModifiedAt !== null) {
      const ageMs = Date.now() - project.lastModifiedAt
      if (ageMs <= 2 * 60 * 60 * 1000) {
        score += 15
      } else if (ageMs <= 24 * 60 * 60 * 1000) {
        score += 8
      } else if (ageMs <= 3 * 24 * 60 * 60 * 1000) {
        score += 3
      }
      evidence.push('项目文件最近有修改')
    }

    if (gitStatus && !gitStatus.isClean) {
      score += 20
      evidence.push(`Git 工作区有 ${gitStatus.changedFiles} 个改动文件`)
    }

    return {
      ...project,
      score,
      lastActiveAt,
      evidence,
      runningTaskCount,
      hasUncommittedChanges: !!gitStatus && !gitStatus.isClean,
      gitBranch: gitStatus?.branch ?? null,
    }
  }

  private createProcessProjectAssociation(
    processInfo: SystemProcessInfo,
    projects: SystemDiscoveredProject[],
    ports: SystemOpenPortInfo[],
    backgroundTasks: SystemBackgroundTaskRecord[]
  ): SystemProcessProjectAssociation {
    let bestProject: SystemDiscoveredProject | null = null
    let bestConfidence = 0
    let bestEvidence: string[] = []

    for (const project of projects) {
      const evidence: string[] = []
      let score = 0

      if (this.isPathWithinProject(project.path, processInfo.cwd)) {
        score += 60
        evidence.push('进程 cwd 位于项目目录中')
      }

      if (backgroundTasks.some((task) => this.isPathWithinProject(project.path, task.cwd))) {
        score += 25
        evidence.push('后台任务记录与该项目匹配')
      }

      if (ports.some((port) => this.isPathWithinProject(project.path, port.cwd))) {
        score += 20
        evidence.push('监听端口对应进程 cwd 位于项目目录中')
      }

      if (processInfo.command.includes(project.path)) {
        score += 18
        evidence.push('命令行中直接包含项目路径')
      } else {
        const projectName = project.name.toLowerCase()
        const commandText = processInfo.command.toLowerCase()
        if (projectName.length >= 4 && commandText.includes(projectName)) {
          score += 10
          evidence.push('命令行中包含项目目录名')
        }
      }

      const confidence = Math.min(0.98, score / 100)
      if (confidence > bestConfidence) {
        bestProject = project
        bestConfidence = confidence
        bestEvidence = evidence
      }
    }

    return {
      process: processInfo,
      project: bestProject,
      confidence: bestProject ? bestConfidence : 0,
      evidence: bestProject ? bestEvidence : [],
      ports,
    }
  }

  private async resolveProjectForContext(
    sessionId: string,
    options: SystemProjectContextOptions,
    snapshot?: ProjectAnalysisSnapshot
  ): Promise<SystemDiscoveredProject | null> {
    if (options.path?.trim()) {
      const resolvedPath = this.resolveProjectPath(sessionId, options.path)
      const snapshotProject = snapshot?.discoveredProjects.find(
        (project) => project.path === resolvedPath
      )
      if (snapshotProject) {
        return snapshotProject
      }

      const candidates = await this.projectDiscoveryStore.discoverProjects({
        rootPaths: [resolvedPath],
        maxDepth: 0,
        limit: 1,
        refresh: true,
      })
      const candidate =
        candidates.find((entry) => entry.path === resolvedPath) ??
        this.createFallbackProjectCandidate(resolvedPath)

      return this.hydrateDiscoveredProject(sessionId, candidate)
    }

    if (snapshot) {
      return this.createActiveProjectInference(
        await this.buildRecentProjectsFromSnapshot(sessionId, snapshot)
      ).project
    }

    return (await this.inferActiveProject(sessionId)).project
  }

  private resolveProjectPath(sessionId: string, path: string): string {
    if (isAbsolute(path)) {
      return resolve(path)
    }

    const activeRoot = this.workspaceRootService.getActiveRootPath(sessionId)
    return activeRoot ? resolve(activeRoot, path) : resolve(homedir(), path)
  }

  private createFallbackProjectCandidate(resolvedPath: string): ProjectDiscoveryCandidate {
    const repoRoot = this.findNearestGitRoot(resolvedPath)

    return {
      path: resolvedPath,
      name: basename(resolvedPath),
      hasGit: repoRoot !== null,
      repoRoot,
      lastModifiedAt: null,
    }
  }

  private findNearestGitRoot(path: string): string | null {
    let currentPath = resolve(path)

    while (true) {
      if (existsSync(join(currentPath, '.git'))) {
        return currentPath
      }

      const parentPath = dirname(currentPath)
      if (parentPath === currentPath) {
        return null
      }

      currentPath = parentPath
    }
  }

  private computeDiscoveryConfidence(hasGit: boolean, projectKindCount: number): number {
    if (hasGit && projectKindCount > 0) {
      return 0.96
    }

    if (projectKindCount > 0) {
      return 0.88
    }

    if (hasGit) {
      return 0.72
    }

    return 0.55
  }

  private isPathWithinProject(projectPath: string, candidatePath: string | null): boolean {
    if (!candidatePath) {
      return false
    }

    return candidatePath === projectPath || candidatePath.startsWith(`${projectPath}/`)
  }

  private suggestNextProjectStep(
    gitStatus: WorkspaceGitStatusResult | null,
    runningTaskCount: number,
    openPortCount: number,
    failedCommandCount: number
  ): string | null {
    if (failedCommandCount > 0) {
      return '最近有失败命令，建议先查看最近一次失败输出。'
    }

    if (runningTaskCount > 0 && openPortCount > 0) {
      return '项目服务正在运行，建议先查看端口和后台任务是否符合预期。'
    }

    if (gitStatus && !gitStatus.isClean) {
      return '工作区有未提交改动，建议先检查改动文件和当前分支。'
    }

    if (openPortCount > 0) {
      return '检测到项目相关端口，建议先确认服务是否已经正常启动。'
    }

    return null
  }

  private buildEnvironmentHeadline(
    activeProject: SystemActiveProjectInference,
    projectContext: SystemProjectContextSummary | null,
    runningTasks: SystemBackgroundTaskRecord[],
    openPorts: SystemOpenPortInfo[]
  ): string {
    if (projectContext) {
      const branchText = projectContext.gitStatus?.branch
        ? `，分支 ${projectContext.gitStatus.branch}`
        : ''
      const portText = openPorts.length
        ? `，监听端口 ${openPorts.map((port) => port.port).join(', ')}`
        : ''
      const taskText = runningTasks.length ? `，有 ${runningTasks.length} 个相关后台任务` : ''

      return `当前最可能活跃项目是 ${projectContext.project.name}${branchText}${taskText}${portText}。`
    }

    if (activeProject.project) {
      return `当前最可能活跃项目是 ${activeProject.project.name}，但还没有收集到完整项目上下文。`
    }

    if (runningTasks.length || openPorts.length) {
      return `当前没有明确推断出活跃项目，但机器上还有 ${runningTasks.length} 个后台任务和 ${openPorts.length} 个监听端口。`
    }

    return '当前没有明显的活跃开发现场信号。'
  }

  private collectEnvironmentRisks(
    systemMetrics: SystemMetricsSnapshot,
    projectContext: SystemProjectContextSummary | null,
    recentLogs: SystemRecentLogEntry[]
  ): string[] {
    const risks: string[] = []

    if (systemMetrics.levels.cpu === 'high') {
      risks.push('CPU 占用偏高，可能会拖慢构建、测试或 dev server 响应。')
    }

    if (systemMetrics.levels.memory === 'high') {
      risks.push('内存压力较高，近期任务可能更容易出现卡顿或 OOM。')
    }

    if (systemMetrics.levels.disk === 'high') {
      risks.push('磁盘使用率较高，可能影响安装依赖和构建产物写入。')
    }

    if (projectContext?.recentFailedCommandRuns.length) {
      risks.push(
        `最近有 ${projectContext.recentFailedCommandRuns.length} 条失败命令，建议先查看失败输出。`
      )
    }

    if (
      projectContext &&
      projectContext.runningTasks.length > 0 &&
      projectContext.openPorts.length === 0
    ) {
      risks.push('检测到项目相关后台任务仍在运行，但还没有关联到监听端口。')
    }

    if (recentLogs.some((entry) => entry.level === 'error')) {
      risks.push('最近日志里出现了错误线索，建议优先查看 read_recent_logs 结果。')
    }

    return [...new Set(risks)]
  }

  private resolvePathEntries(shellEnv: NodeJS.ProcessEnv): string[] {
    const rawPath = shellEnv.PATH ?? shellEnv.Path ?? process.env.PATH ?? ''
    return rawPath
      .split(delimiter)
      .map((entry) => entry.trim())
      .filter(Boolean)
  }

  private getProjectDiscoveryConfig(): SystemProjectDiscoveryConfig {
    return this.configStore.getSystemConfig().projectDiscovery
  }

  private collectRuntimeDiagnosisRisks(
    systemMetrics: SystemMetricsSnapshot,
    projectContext: SystemProjectContextSummary | null,
    recentLogs: SystemRecentLogEntry[],
    runningTasks: SystemBackgroundTaskRecord[],
    openPorts: SystemOpenPortInfo[],
    targetPort: number | null
  ): string[] {
    const risks = this.collectEnvironmentRisks(systemMetrics, projectContext, recentLogs)

    if (targetPort !== null && !openPorts.some((port) => port.port === targetPort)) {
      risks.push(`目标端口 ${targetPort} 当前没有处于监听状态。`)
    }

    if (runningTasks.length > 0 && openPorts.length === 0) {
      risks.push('发现了相关后台任务，但还没有匹配到监听端口。')
    }

    if (projectContext?.recentFailedCommandRuns.length) {
      risks.push('最近有失败命令，优先查看最近一次 stderr 或日志摘要。')
    }

    return [...new Set(risks)]
  }

  private inspectCommand(
    commandName: string,
    pathEntries: string[],
    pathExtValue?: string
  ): SystemEnvironmentCommandAvailability {
    const resolvedPath = this.findCommandPath(
      this.getCommandLookupCandidates(commandName),
      pathEntries,
      pathExtValue
    )
    return {
      name: commandName,
      available: !!resolvedPath,
      path: resolvedPath,
    }
  }

  private findCommandPath(
    commandNames: string[],
    pathEntries: string[],
    pathExtValue?: string
  ): string | null {
    for (const commandName of commandNames) {
      if (isAbsolute(commandName) && existsSync(commandName)) {
        return commandName
      }

      const candidates =
        process.platform === 'win32'
          ? this.buildWindowsCommandCandidates(commandName, pathExtValue)
          : [commandName]

      for (const entry of pathEntries) {
        for (const candidate of candidates) {
          const fullPath = join(entry, candidate)
          if (existsSync(fullPath)) {
            return fullPath
          }
        }
      }
    }

    return null
  }

  private resolveInspectableCommands(commands?: string[]): string[] {
    const normalizedCommands = (commands ?? [])
      .map((commandName) => commandName.trim())
      .filter(Boolean)

    if (normalizedCommands.length) {
      return [...new Set(normalizedCommands)]
    }

    const defaults = ['git', 'rg', 'python3', 'pip', 'node']
    if (process.platform === 'darwin') {
      defaults.push('brew')
    }

    return defaults
  }

  private resolveGlobalSearchRoot(sessionId: string, rootPath?: string): string {
    if (rootPath?.trim()) {
      if (isAbsolute(rootPath)) {
        return resolve(rootPath)
      }

      const activeRoot = this.workspaceRootService.getActiveRootPath(sessionId)
      const baseRoot = activeRoot ?? homedir()
      return resolve(baseRoot, rootPath)
    }

    return resolve(homedir())
  }

  private getCommandLookupCandidates(commandName: string): string[] {
    switch (commandName) {
      case 'pip':
        return ['pip', 'pip3']
      case 'python':
        return ['python', 'python3']
      default:
        return [commandName]
    }
  }

  private buildWindowsCommandCandidates(commandName: string, pathExtValue?: string): string[] {
    const loweredCommand = commandName.toLowerCase()
    const pathExts = (pathExtValue ?? '.EXE;.CMD;.BAT;.COM')
      .split(';')
      .map((value) => value.trim())
      .filter(Boolean)

    if (pathExts.some((ext) => loweredCommand.endsWith(ext.toLowerCase()))) {
      return [commandName]
    }

    return [commandName, ...pathExts.map((ext) => `${commandName}${ext}`)]
  }
}

export { SystemDomainService }
