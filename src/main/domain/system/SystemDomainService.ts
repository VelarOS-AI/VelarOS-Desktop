import type {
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
  SystemEnvironmentInspection,
  SystemDefaultEditorOption,
  SystemOverview,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
  SystemToolInstallSuggestion,
  SystemToolPromptHint,
  WorkspaceRootEntry,
} from '@shared/types'
import type { ConfigStore } from '../../storage/config/ConfigStore'
import type { WorkspaceDomainService, WorkspaceRootService } from '../workspace'
import type { SystemCommandRunner } from '../../storage/system/SystemCommandRunner'
import type { SystemIntegrationRegistry } from '../../storage/system/SystemIntegrationRegistry'
import type { ProjectDiscoveryStore } from '../../storage/system/ProjectDiscoveryStore'
import type { SystemMetricsStore } from '../../storage/system/SystemMetricsStore'
import type { SystemLogStore } from '../../storage/system/SystemLogStore'
import type { SystemPortStore } from '../../storage/system/SystemPortStore'
import type { SystemProcessStore } from '../../storage/system/SystemProcessStore'
import type { SystemSearchStore } from '../../storage/system/SystemSearchStore'
import type { ShellEnvironmentService } from '../../storage/core/ShellEnvironmentService'
import type { SystemBackgroundTaskStore } from '../../storage/system/SystemBackgroundTaskStore'
import type { SystemCommandJournalStore } from '../../storage/system/SystemCommandJournalStore'
import type { SystemDefaultEditorStore } from '../../storage/system/SystemDefaultEditorStore'
import { SystemDesktopOperator } from './SystemDesktopOperator'
import { SystemDevEnvironmentAnalyzer } from './SystemDevEnvironmentAnalyzer'
import { SystemEnvironmentAnalyzer } from './SystemEnvironmentAnalyzer'
import { SystemGlobalSearchAnalyzer } from './SystemGlobalSearchAnalyzer'
import { SystemProjectAnalyzer } from './SystemProjectAnalyzer'
import { SystemRuntimeResourceFacade } from './SystemRuntimeResourceFacade'
import { SystemWorkspaceSessionFacade } from './SystemWorkspaceSessionFacade'

/**
 * 系统领域服务总门面。
 *
 * 这一层把系统能力拆成几个更小的 facade/analyzer：
 * 工作区会话、项目识别、开发环境诊断、桌面操作、shell 环境、全局搜索和运行时资源。
 * 上层 SystemService 只和这个门面交互，不直接感知各个 storage 的组合细节。
 */
class SystemDomainService {
  /** 管理 session 下的工作区根、活动根和系统概览。 */
  private readonly workspaceSessionFacade: SystemWorkspaceSessionFacade
  /** 项目发现、最近项目、项目上下文、进程和项目关联。 */
  private readonly projectAnalyzer: SystemProjectAnalyzer
  /** 汇总日志、端口、进程和项目状态，形成开发环境诊断。 */
  private readonly devEnvironmentAnalyzer: SystemDevEnvironmentAnalyzer
  /** 打开路径、显示文件、打开外部应用等桌面操作。 */
  private readonly desktopOperator: SystemDesktopOperator
  /** shell 环境刷新、工具可用性检查和工具安装。 */
  private readonly environmentAnalyzer: SystemEnvironmentAnalyzer
  /** 在 session 允许的根目录内执行全局路径/内容搜索。 */
  private readonly globalSearchAnalyzer: SystemGlobalSearchAnalyzer
  /** 系统命令、进程、端口、指标、后台任务和命令流水查询。 */
  private readonly runtimeResourceFacade: SystemRuntimeResourceFacade

  constructor(
    workspaceRootService: WorkspaceRootService,
    workspaceDomainService: WorkspaceDomainService,
    systemIntegrationRegistry: SystemIntegrationRegistry,
    systemCommandRunner: SystemCommandRunner,
    systemProcessStore: SystemProcessStore,
    systemPortStore: SystemPortStore,
    systemMetricsStore: SystemMetricsStore,
    projectDiscoveryStore: ProjectDiscoveryStore,
    systemLogStore: SystemLogStore,
    systemSearchStore: SystemSearchStore,
    configStore: ConfigStore,
    shellEnvironmentService: ShellEnvironmentService,
    systemBackgroundTaskStore: SystemBackgroundTaskStore,
    systemCommandJournalStore: SystemCommandJournalStore,
    systemDefaultEditorStore: SystemDefaultEditorStore
  ) {
    // 构造函数只做依赖组合，把具体业务规则下沉到各个专门对象。
    this.workspaceSessionFacade = new SystemWorkspaceSessionFacade(workspaceRootService)
    this.projectAnalyzer = new SystemProjectAnalyzer(
      workspaceRootService,
      workspaceDomainService,
      projectDiscoveryStore,
      systemPortStore,
      systemProcessStore,
      systemBackgroundTaskStore,
      systemCommandJournalStore,
      configStore
    )
    this.devEnvironmentAnalyzer = new SystemDevEnvironmentAnalyzer(
      this.projectAnalyzer,
      systemMetricsStore,
      systemLogStore
    )
    this.desktopOperator = new SystemDesktopOperator(
      systemIntegrationRegistry,
      configStore,
      systemDefaultEditorStore
    )
    this.environmentAnalyzer = new SystemEnvironmentAnalyzer(
      workspaceRootService,
      shellEnvironmentService,
      systemCommandRunner
    )
    this.globalSearchAnalyzer = new SystemGlobalSearchAnalyzer(
      workspaceRootService,
      systemSearchStore
    )
    this.runtimeResourceFacade = new SystemRuntimeResourceFacade(
      systemCommandRunner,
      systemProcessStore,
      systemPortStore,
      systemMetricsStore,
      systemBackgroundTaskStore,
      systemCommandJournalStore
    )
  }

  /** 返回系统总览，是 renderer 系统面板的主入口数据。 */
  getOverview(sessionId: string): SystemOverview {
    return this.workspaceSessionFacade.getOverview(
      sessionId,
      this.desktopOperator.listIntegrationDescriptors()
    )
  }

  /** 开发模式下的仓库根目录，用于展示或调试当前桌面应用自身。 */
  getDevelopmentWorkspaceRoot(): string | null {
    return this.workspaceSessionFacade.getDevelopmentWorkspaceRoot()
  }

  /** 列出可作为默认编辑器的应用。 */
  async listDefaultEditors(): Promise<SystemDefaultEditorOption[]> {
    return this.desktopOperator.listDefaultEditors()
  }

  /** 列出某个 session 的工作区根。 */
  listWorkspaceRoots(sessionId: string): WorkspaceRootEntry[] {
    return this.workspaceSessionFacade.listWorkspaceRoots(sessionId)
  }

  /** 为 session 添加工作区根。 */
  addWorkspaceRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
    return this.workspaceSessionFacade.addWorkspaceRoot(sessionId, path)
  }

  /** 从 session 中移除工作区根。 */
  removeWorkspaceRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
    return this.workspaceSessionFacade.removeWorkspaceRoot(sessionId, path)
  }

  /** 设置活动工作区根，后续相对路径和命令默认落在这里。 */
  setActiveWorkspaceRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
    return this.workspaceSessionFacade.setActiveWorkspaceRoot(sessionId, path)
  }

  /** 删除 session 相关的工作区状态。 */
  async deleteSession(sessionId: string): Promise<void> {
    await this.workspaceSessionFacade.deleteSession(sessionId)
  }

  /** 用系统默认方式打开路径。 */
  async openPath(path: string): Promise<SystemOpenPathResult> {
    return this.desktopOperator.openPath(path)
  }

  /** 在文件管理器中定位路径。 */
  async revealPath(path: string): Promise<SystemRevealPathResult> {
    return this.desktopOperator.revealPath(path)
  }

  /** 打开外部应用，可附带路径/参数等选项。 */
  async openApplication(
    application: string,
    options?: SystemOpenApplicationOptions
  ): Promise<SystemOpenApplicationResult> {
    return this.desktopOperator.openApplication(application, options)
  }

  /** 执行系统级命令；cwd 可以是活动工作区或显式绝对路径。 */
  async runCommand(
    command: string,
    options?: SystemRunCommandOptions,
    allowDangerous?: boolean
  ): Promise<SystemCommandResult> {
    return this.runtimeResourceFacade.runCommand(command, options, allowDangerous)
  }

  /** 查询系统进程列表。 */
  async listProcesses(options?: SystemProcessQueryOptions): Promise<SystemProcessInfo[]> {
    return this.runtimeResourceFacade.listProcesses(options)
  }

  /** 查询监听端口，并可附带进程 cwd。 */
  async listOpenPorts(options?: SystemOpenPortQueryOptions): Promise<SystemOpenPortInfo[]> {
    return this.runtimeResourceFacade.listOpenPorts(options)
  }

  /** 采样 CPU、内存、磁盘、负载和热门进程。 */
  async getSystemMetrics(): Promise<SystemMetricsSnapshot> {
    return this.runtimeResourceFacade.getSystemMetrics()
  }

  /** 在 session 根目录内发现可能的项目。 */
  async discoverProjects(
    sessionId: string,
    options?: SystemProjectDiscoveryOptions
  ): Promise<SystemDiscoveredProject[]> {
    return this.projectAnalyzer.discoverProjects(sessionId, options)
  }

  /** 清理缓存并重新扫描项目发现结果。 */
  async rescanProjectDiscovery(sessionId: string): Promise<SystemProjectRescanResult> {
    return this.projectAnalyzer.rescanProjectDiscovery(sessionId)
  }

  /** 列出最近使用或发现的项目。 */
  async listRecentProjects(
    sessionId: string,
    options?: SystemProjectDiscoveryOptions
  ): Promise<SystemRecentProjectEntry[]> {
    return this.projectAnalyzer.listRecentProjects(sessionId, options)
  }

  /** 根据活动根、最近项目、进程和端口推断当前最可能项目。 */
  async inferActiveProject(
    sessionId: string,
    options?: SystemProjectDiscoveryOptions
  ): Promise<SystemActiveProjectInference> {
    return this.projectAnalyzer.inferActiveProject(sessionId, options)
  }

  /** 获取当前项目上下文摘要，供 UI 或 Agent 判断运行环境。 */
  async getProjectContext(
    sessionId: string,
    options: SystemProjectContextOptions = {}
  ): Promise<SystemProjectContextSummary | null> {
    return this.projectAnalyzer.getProjectContext(sessionId, options)
  }

  /** 从后台任务、命令流水和主进程日志中读取最近异常/输出。 */
  async readRecentLogs(
    sessionId: string,
    options: SystemRecentLogQueryOptions = {}
  ): Promise<SystemRecentLogEntry[]> {
    return this.devEnvironmentAnalyzer.readRecentLogs(sessionId, options)
  }

  /** 把当前进程和已发现项目做关联，常用于判断哪个项目在跑 dev server。 */
  async associateProcessesWithProjects(
    sessionId: string,
    options: SystemProcessProjectAssociationOptions = {}
  ): Promise<SystemProcessProjectAssociation[]> {
    return this.projectAnalyzer.associateProcessesWithProjects(sessionId, options)
  }

  /** 汇总当前开发环境状态。 */
  async summarizeCurrentDevEnvironment(
    sessionId: string,
    options: SystemDevEnvironmentSummaryOptions = {}
  ): Promise<SystemDevEnvironmentSummary> {
    return this.devEnvironmentAnalyzer.summarizeCurrentDevEnvironment(sessionId, options)
  }

  /** 诊断开发运行时问题，例如端口、进程、日志和资源异常。 */
  async diagnoseDevRuntime(
    sessionId: string,
    options: SystemDevRuntimeDiagnosisOptions = {}
  ): Promise<SystemDevRuntimeDiagnosis> {
    return this.devEnvironmentAnalyzer.diagnoseDevRuntime(sessionId, options)
  }

  /** 查询历史命令执行记录。 */
  listCommandRuns(options?: SystemCommandRunQueryOptions): SystemCommandRunRecord[] {
    return this.runtimeResourceFacade.listCommandRuns(options)
  }

  /** 查询后台任务记录，并可只返回仍在运行的任务。 */
  async listBackgroundTasks(
    options?: SystemBackgroundTaskQueryOptions
  ): Promise<SystemBackgroundTaskRecord[]> {
    return this.runtimeResourceFacade.listBackgroundTasks(options)
  }

  /** 在指定 session 可访问的根目录内做全局搜索。 */
  async globalSearch(
    sessionId: string,
    options: SystemGlobalSearchOptions
  ): Promise<SystemGlobalSearchResult> {
    return this.globalSearchAnalyzer.globalSearch(sessionId, options)
  }

  /** 刷新 shell 环境缓存，解决 PATH 变化后工具不可见的问题。 */
  async refreshShellEnvironment(): Promise<SystemShellEnvironmentRefreshResult> {
    return this.environmentAnalyzer.refreshShellEnvironment()
  }

  /** 根据当前 shell 可用工具生成提示词 hint。 */
  async getSystemToolPromptHints(): Promise<SystemToolPromptHint[]> {
    return this.environmentAnalyzer.getSystemToolPromptHints()
  }

  /** 为某条缺失工具命令生成安装建议。 */
  createSystemToolInstallSuggestion(input: {
    command: string
    reason: string
    scope: 'workspace' | 'system'
  }): SystemToolInstallSuggestion | null {
    return this.environmentAnalyzer.createSystemToolInstallSuggestion(input)
  }

  /** 执行系统工具安装请求。 */
  async installSystemTool(request: SystemToolInstallRequest): Promise<SystemToolInstallResult> {
    return this.environmentAnalyzer.installSystemTool(request)
  }

  /** 运行一组环境探测命令并汇总输出。 */
  async inspectEnvironment(
    sessionId: string,
    commands?: string[]
  ): Promise<SystemEnvironmentInspection> {
    return this.environmentAnalyzer.inspectEnvironment(sessionId, commands)
  }
}

export { SystemDomainService }
