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
  SystemMetricsSnapshot,
  SystemOpenPortInfo,
  SystemOpenPortQueryOptions,
  SystemProcessInfo,
  SystemProcessQueryOptions,
  SystemRunCommandOptions,
} from '@velaros-ai/system'

import type {
  SystemSessionBackgroundTasksTerminateRequest,
  SystemSessionBackgroundTasksTerminateResult,
} from '@velaros/ipc'
import type { SystemBackgroundTasksChangedEvent } from '@velaros/ipc'

import type { SystemCommands } from '../storage/commands/Runner'
import type { ProcessMetrics } from '../storage/process/Metrics'
import type { PortStore } from '../storage/process/Ports'
import type { ProcessStore } from '../storage/process/Processes'

/**
 * 系统运行时资源门面。
 *
 * 这是 SystemDomainService 面向命令、进程、端口、资源指标和运行记录的薄封装，
 * 目的是把这些 runtime storage 聚合成一个依赖点。
 */
class RuntimeResources {
  constructor(
    private readonly systemCommands: SystemCommands,
    private readonly processes: ProcessStore,
    private readonly ports: PortStore,
    private readonly metrics: ProcessMetrics,
    private readonly systemBackgroundTaskStore: BackgroundTasks,
    private readonly systemCommandJournalStore: CommandJournal
  ) {}

  /** 执行系统命令。 */
  public async runCommand(
    command: string,
    options?: SystemRunCommandOptions,
    allowDangerous?: boolean,
    abortSignal?: AbortSignal
  ): Promise<SystemCommandResult> {
    return this.systemCommands.runCommand(command, options, allowDangerous, abortSignal)
  }

  /** 列出系统进程。 */
  public async listProcesses(options?: SystemProcessQueryOptions): Promise<SystemProcessInfo[]> {
    return this.processes.listProcesses(options)
  }

  /** 列出监听端口。 */
  public async listOpenPorts(options?: SystemOpenPortQueryOptions): Promise<SystemOpenPortInfo[]> {
    return this.ports.listOpenPorts(options)
  }

  /** 获取系统资源快照。 */
  public async getSystemMetrics(): Promise<SystemMetricsSnapshot> {
    return this.metrics.getSystemMetrics()
  }

  /** 查询命令执行流水。 */
  public listCommandRuns(options?: SystemCommandRunQueryOptions): SystemCommandRunRecord[] {
    return this.systemCommandJournalStore.listCommandRuns(options)
  }

  /** 查询后台任务。 */
  public async listBackgroundTasks(
    options?: SystemBackgroundTaskQueryOptions
  ): Promise<SystemBackgroundTaskRecord[]> {
    return this.systemBackgroundTaskStore.listBackgroundTasks(options)
  }

  /** 订阅后台任务记录/终止变更。 */
  public subscribeBackgroundTaskChanges(
    listener: (event: SystemBackgroundTasksChangedEvent) => void
  ): () => void {
    return this.systemBackgroundTaskStore.subscribeChanges(listener)
  }

  /** 终止单个受管后台任务。 */
  public terminateBackgroundTask(
    request: SystemBackgroundTaskTerminateRequest
  ): Promise<SystemBackgroundTaskTerminateResult> {
    return this.systemBackgroundTaskStore.terminateBackgroundTask(request)
  }

  /** 终止某个会话下所有仍在运行的受管后台任务。 */
  public terminateSessionBackgroundTasks(
    request: SystemSessionBackgroundTasksTerminateRequest
  ): Promise<SystemSessionBackgroundTasksTerminateResult> {
    return this.systemBackgroundTaskStore.terminateSessionBackgroundTasks(request)
  }
}

export { RuntimeResources }
