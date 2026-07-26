import type { SystemActiveProjectInference, SystemBackgroundTaskQueryOptions, SystemBackgroundTaskRecord, SystemBackgroundTaskTerminateRequest, SystemBackgroundTaskTerminateResult, SystemCommandResult, SystemCommandRunQueryOptions, SystemCommandRunRecord, SystemDevEnvironmentSummary, SystemDevEnvironmentSummaryOptions, SystemDevRuntimeDiagnosis, SystemDevRuntimeDiagnosisOptions, SystemDiscoveredProject, SystemEnvironmentInspection, SystemGlobalSearchOptions, SystemGlobalSearchResult, SystemMetricsSnapshot, SystemOpenApplicationOptions, SystemOpenApplicationResult, SystemOpenPathResult, SystemOpenPortInfo, SystemOpenPortQueryOptions, SystemOverview, SystemProcessInfo, SystemProcessProjectAssociation, SystemProcessProjectAssociationOptions, SystemProcessQueryOptions, SystemProjectContextOptions, SystemProjectContextSummary, SystemProjectDiscoveryOptions, SystemRecentLogEntry, SystemRecentLogQueryOptions, SystemRecentProjectEntry, SystemRevealPathResult, SystemRunCommandOptions, SystemShellEnvironmentRefreshResult, SystemToolInstallRequest, SystemToolInstallResult, SystemToolInstallSuggestion, SystemToolPromptHint } from '@velaros-ai/system-tools'
import type { SystemProjectRescanResult } from '@velaros-ai/system-tools'
import type { WorkspaceRootEntry } from '@velaros-ai/workspace'

import type { SystemDefaultEditorOption, SystemOpenPathOptions, SystemSessionBackgroundTasksTerminateRequest, SystemSessionBackgroundTasksTerminateResult, SystemWorkspaceRootAddOptions, SystemWorkspaceRootScope } from '@velaros/ipc'
import type { SystemBackgroundTasksChangedEvent } from '@velaros/ipc'

import type { ConfigStore } from '../../config/Store'
import type { ShellEnvService } from '../../storage/core/ShellEnv'
import type { WorkspaceDomainService, WorkspaceRootService } from '../../workspace/domain'
import type { BackgroundTasks } from '../storage/commands/BackgroundTasks'
import type { CommandJournal } from '../storage/commands/Journal'
import type { SystemCommands } from '../storage/commands/Runner'
import type { DefaultEditorStore } from '../storage/integrations/DefaultEditor'
import type { IntegrationRegistry } from '../storage/integrations/Registry'
import type { LogStore } from '../storage/Logs'
import type { ProcessMetrics } from '../storage/process/Metrics'
import type { PortStore } from '../storage/process/Ports'
import type { ProcessStore } from '../storage/process/Processes'
import type { ProjectDiscovery } from '../storage/Projects'
import type { SystemSearchStore } from '../storage/SearchStore'

import { DesktopOperator } from './Desktop'
import type { DesktopPointerDriver } from './DesktopPointer'
import { DevEnvironmentAnalyzer } from './DevEnvironment'
import { EnvironmentAnalyzer } from './Environment'
import { ProjectAnalyzer } from './Project'
import { RuntimeResources } from './RuntimeResources'
import { GlobalSearchAnalyzer } from './Search'
import { WorkspaceSessions } from './WorkspaceSession'

type SystemSessionDeleteListener = (sessionId: string) => void | Promise<void>

/**
 * 系统领域服务总门面。
 *
 * 这一层把系统能力拆成几个更小的 facade/analyzer：
 * 工作区会话、项目识别、开发环境诊断、桌面操作、shell 环境、全局搜索和运行时资源。
 * 上层 SystemService 只和这个门面交互，不直接感知各个 storage 的组合细节。
 */
class SystemDomainService {
  /** 管理 session 下的工作区根、活动根和系统概览。 */
  private readonly workspaceSessions: WorkspaceSessions
  /** 项目发现、最近项目、项目上下文、进程和项目关联。 */
  private readonly projectAnalyzer: ProjectAnalyzer
  /** 汇总日志、端口、进程和项目状态，形成开发环境诊断。 */
  private readonly devEnvironment: DevEnvironmentAnalyzer
  /** 打开路径、显示文件、打开外部应用等桌面操作。 */
  private readonly desktopOperator: DesktopOperator
  /** shell 环境刷新、工具可用性检查和工具安装。 */
  private readonly environmentAnalyzer: EnvironmentAnalyzer
  /** 在 session 允许的根目录内执行全局路径/内容搜索。 */
  private readonly searchAnalyzer: GlobalSearchAnalyzer
  /** 系统命令、进程、端口、指标、后台任务和命令流水查询。 */
  private readonly runtimeResources: RuntimeResources
  /** 删除 session 前通知长生命周期运行时释放内存态资源。 */
  private readonly sessionDeleteListeners = new Set<SystemSessionDeleteListener>()

  constructor(
    workspaceRootService: WorkspaceRootService,
    workspaceDomainService: WorkspaceDomainService,
    integrations: IntegrationRegistry,
    systemCommands: SystemCommands,
    processes: ProcessStore,
    ports: PortStore,
    metrics: ProcessMetrics,
    projects: ProjectDiscovery,
    logs: LogStore,
    systemSearchStore: SystemSearchStore,
    configStore: ConfigStore,
    shellEnvService: ShellEnvService,
    systemBackgroundTaskStore: BackgroundTasks,
    systemCommandJournalStore: CommandJournal,
    defaultEditor: DefaultEditorStore,
    desktopPointerDriver?: DesktopPointerDriver
  ) {
    // 构造函数只做依赖组合，把具体业务规则下沉到各个专门对象。
    this.workspaceSessions = new WorkspaceSessions(workspaceRootService)
    this.projectAnalyzer = new ProjectAnalyzer(
      workspaceRootService,
      workspaceDomainService,
      projects,
      ports,
      processes,
      systemBackgroundTaskStore,
      systemCommandJournalStore,
      configStore
    )
    this.devEnvironment = new DevEnvironmentAnalyzer(this.projectAnalyzer, metrics, logs)
    this.desktopOperator = new DesktopOperator(
      integrations,
      configStore,
      defaultEditor,
      desktopPointerDriver
    )
    this.environmentAnalyzer = new EnvironmentAnalyzer(
      workspaceRootService,
      shellEnvService,
      systemCommands
    )
    this.searchAnalyzer = new GlobalSearchAnalyzer(workspaceRootService, systemSearchStore)
    this.runtimeResources = new RuntimeResources(
      systemCommands,
      processes,
      ports,
      metrics,
      systemBackgroundTaskStore,
      systemCommandJournalStore
    )
  }

  /** 返回系统总览，是 renderer 系统面板的主入口数据。 */
  public getOverview(sessionId: string): SystemOverview {
    return this.workspaceSessions.getOverview(
      sessionId,
      this.desktopOperator.listIntegrationDescriptors()
    )
  }

  /** 开发模式下的仓库根目录，用于展示或调试当前桌面应用自身。 */
  public getDevelopmentWorkspaceRoot(): Nullable<string> {
    return this.workspaceSessions.getDevelopmentWorkspaceRoot()
  }

  /** 列出可作为默认编辑器的应用。 */
  public async listDefaultEditors(): Promise<SystemDefaultEditorOption[]> {
    return this.desktopOperator.listDefaultEditors()
  }

  /** 列出某个 session 的工作区根。 */
  public listWorkspaceRoots(sessionId: string): WorkspaceRootEntry[] {
    return this.workspaceSessions.listWorkspaceRoots(sessionId)
  }

  /** 为 session 添加工作区根。 */
  public addWorkspaceRoot(
    sessionId: string,
    path: string,
    options?: SystemWorkspaceRootAddOptions
  ): WorkspaceRootEntry[] {
    return this.workspaceSessions.addWorkspaceRoot(sessionId, path, options)
  }

  /** 从 session 中移除工作区根。 */
  public removeWorkspaceRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
    return this.workspaceSessions.removeWorkspaceRoot(sessionId, path)
  }

  /** 设置活动工作区根，后续相对路径和命令默认落在这里。 */
  public setActiveWorkspaceRoot(
    sessionId: string,
    path: string,
    scope: SystemWorkspaceRootScope = 'project'
  ): WorkspaceRootEntry[] {
    return this.workspaceSessions.setActiveWorkspaceRoot(sessionId, path, scope)
  }

  /** 切回系统工作区；隐藏系统根只作为当前空间，不暴露为项目 root。 */
  public setSystemWorkspaceActive(sessionId: string): WorkspaceRootEntry[] {
    return this.workspaceSessions.setSystemWorkspaceActive(sessionId)
  }

  /** 删除 session 相关的工作区状态。 */
  public async deleteSession(sessionId: string): Promise<void> {
    for (const listener of [...this.sessionDeleteListeners]) {
      await listener(sessionId)
    }
    await this.workspaceSessions.deleteSession(sessionId)
  }

  public addSessionDeleteListener(listener: SystemSessionDeleteListener): () => void {
    this.sessionDeleteListeners.add(listener)
    return () => {
      this.sessionDeleteListeners.delete(listener)
    }
  }

  /** 用系统默认方式打开路径。 */
  public async openPath(
    path: string,
    options: SystemOpenPathOptions = {}
  ): Promise<SystemOpenPathResult> {
    return this.desktopOperator.openPath(path, options)
  }

  /** 在文件管理器中定位路径。 */
  public async revealPath(path: string): Promise<SystemRevealPathResult> {
    return this.desktopOperator.revealPath(path)
  }

  /** 打开外部应用，可附带路径/参数等选项。 */
  public async openApplication(
    application: string,
    options?: SystemOpenApplicationOptions
  ): Promise<SystemOpenApplicationResult> {
    return this.desktopOperator.openApplication(application, options)
  }

  /** 执行系统级命令；cwd 可以是活动工作区或显式绝对路径。 */
  public async runCommand(
    command: string,
    options?: SystemRunCommandOptions,
    allowDangerous?: boolean,
    abortSignal?: AbortSignal
  ): Promise<SystemCommandResult> {
    return this.runtimeResources.runCommand(command, options, allowDangerous, abortSignal)
  }

  /** 查询系统进程列表。 */
  public async listProcesses(options?: SystemProcessQueryOptions): Promise<SystemProcessInfo[]> {
    return this.runtimeResources.listProcesses(options)
  }

  /** 查询监听端口，并可附带进程 cwd。 */
  public async listOpenPorts(options?: SystemOpenPortQueryOptions): Promise<SystemOpenPortInfo[]> {
    return this.runtimeResources.listOpenPorts(options)
  }

  /** 采样 CPU、内存、磁盘、负载和热门进程。 */
  public async getSystemMetrics(): Promise<SystemMetricsSnapshot> {
    return this.runtimeResources.getSystemMetrics()
  }

  /** 在 session 根目录内发现可能的项目。 */
  public async discoverProjects(
    sessionId: string,
    options?: SystemProjectDiscoveryOptions
  ): Promise<SystemDiscoveredProject[]> {
    return this.projectAnalyzer.discoverProjects(sessionId, options)
  }

  /** 清理缓存并重新扫描项目发现结果。 */
  public async rescanProjectDiscovery(sessionId: string): Promise<SystemProjectRescanResult> {
    return this.projectAnalyzer.rescanProjectDiscovery(sessionId)
  }

  /** 列出最近使用或发现的项目。 */
  public async listRecentProjects(
    sessionId: string,
    options?: SystemProjectDiscoveryOptions
  ): Promise<SystemRecentProjectEntry[]> {
    return this.projectAnalyzer.listRecentProjects(sessionId, options)
  }

  /** 根据活动根、最近项目、进程和端口推断当前最可能项目。 */
  public async inferActiveProject(
    sessionId: string,
    options?: SystemProjectDiscoveryOptions
  ): Promise<SystemActiveProjectInference> {
    return this.projectAnalyzer.inferActiveProject(sessionId, options)
  }

  /** 获取当前项目上下文摘要，供 UI 或 Agent 判断运行环境。 */
  public async getProjectContext(
    sessionId: string,
    options: SystemProjectContextOptions = {}
  ): Promise<Nullable<SystemProjectContextSummary>> {
    return this.projectAnalyzer.getProjectContext(sessionId, options)
  }

  /** 从后台任务、命令流水和主进程日志中读取最近异常/输出。 */
  public async readRecentLogs(
    sessionId: string,
    options: SystemRecentLogQueryOptions = {}
  ): Promise<SystemRecentLogEntry[]> {
    return this.devEnvironment.readRecentLogs(sessionId, options)
  }

  /** 把当前进程和已发现项目做关联，常用于判断哪个项目在跑 dev server。 */
  public async associateProcessesWithProjects(
    sessionId: string,
    options: SystemProcessProjectAssociationOptions = {}
  ): Promise<SystemProcessProjectAssociation[]> {
    return this.projectAnalyzer.associateProcessesWithProjects(sessionId, options)
  }

  /** 汇总当前开发环境状态。 */
  public async summarizeCurrentDevEnvironment(
    sessionId: string,
    options: SystemDevEnvironmentSummaryOptions = {}
  ): Promise<SystemDevEnvironmentSummary> {
    return this.devEnvironment.summarizeCurrentDevEnvironment(sessionId, options)
  }

  /** 诊断开发运行时问题，例如端口、进程、日志和资源异常。 */
  public async diagnoseDevRuntime(
    sessionId: string,
    options: SystemDevRuntimeDiagnosisOptions = {}
  ): Promise<SystemDevRuntimeDiagnosis> {
    return this.devEnvironment.diagnoseDevRuntime(sessionId, options)
  }

  /** 查询历史命令执行记录。 */
  public listCommandRuns(options?: SystemCommandRunQueryOptions): SystemCommandRunRecord[] {
    return this.runtimeResources.listCommandRuns(options)
  }

  /** 查询后台任务记录，并可只返回仍在运行的任务。 */
  public async listBackgroundTasks(
    options?: SystemBackgroundTaskQueryOptions
  ): Promise<SystemBackgroundTaskRecord[]> {
    return this.runtimeResources.listBackgroundTasks(options)
  }

  /** 订阅后台任务记录/终止变更。 */
  public subscribeBackgroundTaskChanges(
    listener: (event: SystemBackgroundTasksChangedEvent) => void
  ): () => void {
    return this.runtimeResources.subscribeBackgroundTaskChanges(listener)
  }

  /** 终止单个受管后台任务。 */
  public terminateBackgroundTask(
    request: SystemBackgroundTaskTerminateRequest
  ): SystemBackgroundTaskTerminateResult {
    return this.runtimeResources.terminateBackgroundTask(request)
  }

  /** 终止某个会话下所有仍在运行的受管后台任务。 */
  public terminateSessionBackgroundTasks(
    request: SystemSessionBackgroundTasksTerminateRequest
  ): Promise<SystemSessionBackgroundTasksTerminateResult> {
    return this.runtimeResources.terminateSessionBackgroundTasks(request)
  }

  /** 在指定 session 可访问的根目录内做全局搜索。 */
  public async globalSearch(
    sessionId: string,
    options: SystemGlobalSearchOptions,
    abortSignal?: AbortSignal
  ): Promise<SystemGlobalSearchResult> {
    return this.searchAnalyzer.globalSearch(sessionId, options, abortSignal)
  }

  /** 刷新 shell 环境缓存，解决 PATH 变化后工具不可见的问题。 */
  public async refreshShellEnvironment(): Promise<SystemShellEnvironmentRefreshResult> {
    return this.environmentAnalyzer.refreshShellEnvironment()
  }

  /** 根据当前 shell 可用工具生成提示词 hint。 */
  public async getSystemToolPromptHints(): Promise<SystemToolPromptHint[]> {
    return this.environmentAnalyzer.getSystemToolPromptHints()
  }

  /** 为某条缺失工具命令生成安装建议。 */
  public createSystemToolInstallSuggestion(input: {
    command: string
    reason: string
    scope: 'workspace' | 'system'
  }): Nullable<SystemToolInstallSuggestion> {
    return this.environmentAnalyzer.createSystemToolInstallSuggestion(input)
  }

  /** 执行系统工具安装请求。 */
  public async installSystemTool(
    request: SystemToolInstallRequest
  ): Promise<SystemToolInstallResult> {
    return this.environmentAnalyzer.installSystemTool(request)
  }

  /** 运行一组环境探测命令并汇总输出。 */
  public async inspectEnvironment(
    sessionId: string,
    commands?: string[]
  ): Promise<SystemEnvironmentInspection> {
    return this.environmentAnalyzer.inspectEnvironment(sessionId, commands)
  }
}

export { SystemDomainService }
