import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { WorkspaceRootServiceApi } from '@main/platform/application/services/WorkspaceRootService'
import type { BackgroundTasks } from '@main/kernel/commands/BackgroundTasks'
import type { CommandJournal } from '@main/kernel/commands/Journal'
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
  SystemSessionBackgroundTasksTerminateRequest,
  SystemSessionBackgroundTasksTerminateResult,
} from '@velaros/ipc'

import type { ShellEnvironmentApi } from '@velaros-ai/velaros/shell'
import type { SystemCommands } from '../storage/commands/Runner'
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
 * IPC 与工具上下文通过此服务调用系统能力。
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
    workspaceRootService: WorkspaceRootServiceApi,
    integrations: IntegrationRegistry,
    systemCommands: SystemCommands,
    processes: ProcessStore,
    ports: PortStore,
    metrics: ProcessMetrics,
    systemSearchStore: SystemSearchStore,
    shellEnvironment: ShellEnvironmentApi,
    systemBackgroundTaskStore: BackgroundTasks,
    systemCommandJournalStore: CommandJournal,
    desktopPointerDriver?: DesktopPointerDriver
  ) {
    // 构造函数只做依赖组合，把具体业务规则下沉到各个专门对象。
    this.desktopOperator = new DesktopOperator(integrations, desktopPointerDriver)
    this.environmentAnalyzer = new EnvironmentAnalyzer(shellEnvironment, systemCommands)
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

  /** 账号失效时等待受管后台进程逐批终止。 */
  public async terminateAllBackgroundTasks(): Promise<number> {
    let terminated = 0
    for (let pass = 0; pass < 100; pass += 1) {
      const tasks = await this.listBackgroundTasks({
        onlyRunning: true,
        limit: 100,
      })
      if (tasks.length === 0) break
      let progressed = false
      for (const task of tasks) {
        try {
          const result = await this.terminateBackgroundTask({
            taskId: task.id,
            force: true,
          })
          if (result.terminated) {
            terminated += 1
            progressed = true
          }
        } catch (error) {
          Log.tag('SystemDomainService').warn('Failed to terminate task after account lock', {
            taskId: task.id,
            error: AppError.from(error),
          })
        }
      }
      if (!progressed) break
    }
    return terminated
  }

  public listIntegrationDescriptors(): DesktopIntegrationDescriptor[] {
    return this.desktopOperator.listIntegrationDescriptors()
  }

  /** 用系统默认方式打开路径。 */
  public async openPath(path: string): Promise<SystemOpenPathResult> {
    return this.desktopOperator.openPath(path)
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
  ): Promise<SystemBackgroundTaskTerminateResult> {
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
