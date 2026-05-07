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

class SystemRuntimeResourceFacade {
  constructor(
    private readonly systemCommandRunner: SystemCommandRunner,
    private readonly systemProcessStore: SystemProcessStore,
    private readonly systemPortStore: SystemPortStore,
    private readonly systemMetricsStore: SystemMetricsStore,
    private readonly systemBackgroundTaskStore: SystemBackgroundTaskStore,
    private readonly systemCommandJournalStore: SystemCommandJournalStore
  ) {}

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

  listCommandRuns(options?: SystemCommandRunQueryOptions): SystemCommandRunRecord[] {
    return this.systemCommandJournalStore.listCommandRuns(options)
  }

  async listBackgroundTasks(
    options?: SystemBackgroundTaskQueryOptions
  ): Promise<SystemBackgroundTaskRecord[]> {
    return this.systemBackgroundTaskStore.listBackgroundTasks(options)
  }
}

export { SystemRuntimeResourceFacade }
