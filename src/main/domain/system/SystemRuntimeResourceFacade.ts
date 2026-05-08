import type {
  SystemBackgroundTaskQueryOptions,
  SystemBackgroundTaskRecord,
  SystemCommandResult,
  SystemCommandRunQueryOptions,
  SystemCommandRunRecord,
  SystemMetricsSnapshot,
  SystemOpenPortInfo,
  SystemOpenPortQueryOptions,
  SystemProcessInfo,
  SystemProcessQueryOptions,
  SystemRunCommandOptions,
} from '@shared/types'
import type { SystemBackgroundTaskStore } from '../../storage/system/SystemBackgroundTaskStore'
import type { SystemCommandJournalStore } from '../../storage/system/SystemCommandJournalStore'
import type { SystemCommandRunner } from '../../storage/system/SystemCommandRunner'
import type { SystemMetricsStore } from '../../storage/system/SystemMetricsStore'
import type { SystemPortStore } from '../../storage/system/SystemPortStore'
import type { SystemProcessStore } from '../../storage/system/SystemProcessStore'

/**
 * 系统运行时资源门面。
 *
 * 这是 SystemDomainService 面向命令、进程、端口、资源指标和运行记录的薄封装，
 * 目的是把这些 runtime storage 聚合成一个依赖点。
 */
class SystemRuntimeResourceFacade {
  constructor(
    private readonly systemCommandRunner: SystemCommandRunner,
    private readonly systemProcessStore: SystemProcessStore,
    private readonly systemPortStore: SystemPortStore,
    private readonly systemMetricsStore: SystemMetricsStore,
    private readonly systemBackgroundTaskStore: SystemBackgroundTaskStore,
    private readonly systemCommandJournalStore: SystemCommandJournalStore
  ) {}

  /** 执行系统命令。 */
  async runCommand(
    command: string,
    options?: SystemRunCommandOptions,
    allowDangerous?: boolean
  ): Promise<SystemCommandResult> {
    return this.systemCommandRunner.runCommand(command, options, allowDangerous)
  }

  /** 列出系统进程。 */
  async listProcesses(options?: SystemProcessQueryOptions): Promise<SystemProcessInfo[]> {
    return this.systemProcessStore.listProcesses(options)
  }

  /** 列出监听端口。 */
  async listOpenPorts(options?: SystemOpenPortQueryOptions): Promise<SystemOpenPortInfo[]> {
    return this.systemPortStore.listOpenPorts(options)
  }

  /** 获取系统资源快照。 */
  async getSystemMetrics(): Promise<SystemMetricsSnapshot> {
    return this.systemMetricsStore.getSystemMetrics()
  }

  /** 查询命令执行流水。 */
  listCommandRuns(options?: SystemCommandRunQueryOptions): SystemCommandRunRecord[] {
    return this.systemCommandJournalStore.listCommandRuns(options)
  }

  /** 查询后台任务。 */
  async listBackgroundTasks(
    options?: SystemBackgroundTaskQueryOptions
  ): Promise<SystemBackgroundTaskRecord[]> {
    return this.systemBackgroundTaskStore.listBackgroundTasks(options)
  }
}

export { SystemRuntimeResourceFacade }
