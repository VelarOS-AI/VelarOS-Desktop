import type { BackgroundTasks } from '@main/host/commands/BackgroundTasks'
import type { CommandJournal } from '@main/host/commands/Journal'
import type { WorkspaceRootService } from '@mods/project/main/domain'
import type {
  SystemBackgroundTaskQueryOptions,
  SystemBackgroundTaskRecord,
  SystemBackgroundTaskTerminateRequest,
  SystemBackgroundTaskTerminateResult,
  SystemCommandResult,
  SystemCommandRunQueryOptions,
  SystemCommandRunRecord,
  SystemEnvironmentInspection,
  SystemGlobalSearchOptions,
  SystemGlobalSearchResult,
  SystemMetricsSnapshot,
  SystemOpenApplicationOptions,
  SystemOpenApplicationResult,
  SystemOpenPathResult,
  SystemOpenPortInfo,
  SystemOpenPortQueryOptions,
  SystemProcessInfo,
  SystemProcessQueryOptions,
  SystemRevealPathResult,
  SystemRunCommandOptions,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
  SystemToolInstallSuggestion,
  SystemToolPromptHint,
} from '@velaros-ai/system'

import type {
  DesktopIntegrationDescriptor,
  SystemBackgroundTasksChangedEvent,
  SystemDefaultEditorOption,
  SystemOpenPathOptions,
  SystemSessionBackgroundTasksTerminateRequest,
  SystemSessionBackgroundTasksTerminateResult,
} from '@velaros/ipc'

import type { ConfigStore } from '../../../../main/config/Store'
import type { ShellEnvService } from '../../../../main/storage/core/ShellEnv'
import type { SystemCommands } from '../storage/commands/Runner'
import type { DefaultEditorStore } from '../storage/integrations/DefaultEditor'
import type { IntegrationRegistry } from '../storage/integrations/Registry'
import type { ProcessMetrics } from '../storage/process/Metrics'
import type { PortStore } from '../storage/process/Ports'
import type { ProcessStore } from '../storage/process/Processes'
import type { SystemSearchStore } from '../storage/SearchStore'

import { DesktopOperator } from './Desktop'
import type { DesktopPointerDriver } from './DesktopPointer'
import { EnvironmentAnalyzer } from './Environment'
import { RuntimeResources } from './RuntimeResources'
import { GlobalSearchAnalyzer } from './Search'

/**
 * 系统领域服务总门面。
 *
 * 这一层组合 Desktop 空间概览、桌面操作、shell 环境、全局搜索和运行时资源。
 * 上层 DesktopSpaceService 只和这个门面交互，不直接感知各个 storage 的组合细节。
 */
class SystemDomainService {
  /** 打开路径、显示文件、打开外部应用等桌面操作。 */
  private readonly desktopOperator: DesktopOperator
  /** shell 环境刷新、工具可用性检查和工具安装。 */
  private readonly environmentAnalyzer: EnvironmentAnalyzer
  /** 在 session 允许的根目录内执行全局路径/内容搜索。 */
  private readonly searchAnalyzer: GlobalSearchAnalyzer
  /** 系统命令、进程、端口、指标、后台任务和命令流水查询。 */
  private readonly runtimeResources: RuntimeResources
  constructor(
    workspaceRootService: WorkspaceRootService,
    integrations: IntegrationRegistry,
    systemCommands: SystemCommands,
    processes: ProcessStore,
    ports: PortStore,
    metrics: ProcessMetrics,
    systemSearchStore: SystemSearchStore,
    configStore: ConfigStore,
    shellEnvService: ShellEnvService,
    systemBackgroundTaskStore: BackgroundTasks,
    systemCommandJournalStore: CommandJournal,
    defaultEditor: DefaultEditorStore,
    desktopPointerDriver?: DesktopPointerDriver
  ) {
    // 构造函数只做依赖组合，把具体业务规则下沉到各个专门对象。
    this.desktopOperator = new DesktopOperator(
      integrations,
      configStore,
      defaultEditor,
      desktopPointerDriver
    )
    this.environmentAnalyzer = new EnvironmentAnalyzer(shellEnvService, systemCommands)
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

  public listIntegrationDescriptors(): DesktopIntegrationDescriptor[] {
    return this.desktopOperator.listIntegrationDescriptors()
  }

  /** 列出可作为默认编辑器的应用。 */
  public async listDefaultEditors(): Promise<SystemDefaultEditorOption[]> {
    return this.desktopOperator.listDefaultEditors()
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
    scope: 'project' | 'system'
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
