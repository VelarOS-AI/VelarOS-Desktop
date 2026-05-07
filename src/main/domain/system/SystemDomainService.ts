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

class SystemDomainService {
  private readonly workspaceSessionFacade: SystemWorkspaceSessionFacade
  private readonly projectAnalyzer: SystemProjectAnalyzer
  private readonly devEnvironmentAnalyzer: SystemDevEnvironmentAnalyzer
  private readonly desktopOperator: SystemDesktopOperator
  private readonly environmentAnalyzer: SystemEnvironmentAnalyzer
  private readonly globalSearchAnalyzer: SystemGlobalSearchAnalyzer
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

  getOverview(sessionId: string): SystemOverview {
    return this.workspaceSessionFacade.getOverview(
      sessionId,
      this.desktopOperator.listIntegrationDescriptors()
    )
  }

  getDevelopmentWorkspaceRoot(): string | null {
    return this.workspaceSessionFacade.getDevelopmentWorkspaceRoot()
  }

  async listDefaultEditors(): Promise<SystemDefaultEditorOption[]> {
    return this.desktopOperator.listDefaultEditors()
  }

  listWorkspaceRoots(sessionId: string): WorkspaceRootEntry[] {
    return this.workspaceSessionFacade.listWorkspaceRoots(sessionId)
  }

  addWorkspaceRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
    return this.workspaceSessionFacade.addWorkspaceRoot(sessionId, path)
  }

  removeWorkspaceRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
    return this.workspaceSessionFacade.removeWorkspaceRoot(sessionId, path)
  }

  setActiveWorkspaceRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
    return this.workspaceSessionFacade.setActiveWorkspaceRoot(sessionId, path)
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.workspaceSessionFacade.deleteSession(sessionId)
  }

  async openPath(path: string): Promise<SystemOpenPathResult> {
    return this.desktopOperator.openPath(path)
  }

  async revealPath(path: string): Promise<SystemRevealPathResult> {
    return this.desktopOperator.revealPath(path)
  }

  async openApplication(
    application: string,
    options?: SystemOpenApplicationOptions
  ): Promise<SystemOpenApplicationResult> {
    return this.desktopOperator.openApplication(application, options)
  }

  async runCommand(
    command: string,
    options?: SystemRunCommandOptions,
    allowDangerous?: boolean
  ): Promise<SystemCommandResult> {
    return this.runtimeResourceFacade.runCommand(command, options, allowDangerous)
  }

  async listProcesses(options?: SystemProcessQueryOptions): Promise<SystemProcessInfo[]> {
    return this.runtimeResourceFacade.listProcesses(options)
  }

  async listOpenPorts(options?: SystemOpenPortQueryOptions): Promise<SystemOpenPortInfo[]> {
    return this.runtimeResourceFacade.listOpenPorts(options)
  }

  async getSystemMetrics(): Promise<SystemMetricsSnapshot> {
    return this.runtimeResourceFacade.getSystemMetrics()
  }

  async discoverProjects(
    sessionId: string,
    options?: SystemProjectDiscoveryOptions
  ): Promise<SystemDiscoveredProject[]> {
    return this.projectAnalyzer.discoverProjects(sessionId, options)
  }

  async rescanProjectDiscovery(sessionId: string): Promise<SystemProjectRescanResult> {
    return this.projectAnalyzer.rescanProjectDiscovery(sessionId)
  }

  async listRecentProjects(
    sessionId: string,
    options?: SystemProjectDiscoveryOptions
  ): Promise<SystemRecentProjectEntry[]> {
    return this.projectAnalyzer.listRecentProjects(sessionId, options)
  }

  async inferActiveProject(
    sessionId: string,
    options?: SystemProjectDiscoveryOptions
  ): Promise<SystemActiveProjectInference> {
    return this.projectAnalyzer.inferActiveProject(sessionId, options)
  }

  async getProjectContext(
    sessionId: string,
    options: SystemProjectContextOptions = {}
  ): Promise<SystemProjectContextSummary | null> {
    return this.projectAnalyzer.getProjectContext(sessionId, options)
  }

  async readRecentLogs(
    sessionId: string,
    options: SystemRecentLogQueryOptions = {}
  ): Promise<SystemRecentLogEntry[]> {
    return this.devEnvironmentAnalyzer.readRecentLogs(sessionId, options)
  }

  async associateProcessesWithProjects(
    sessionId: string,
    options: SystemProcessProjectAssociationOptions = {}
  ): Promise<SystemProcessProjectAssociation[]> {
    return this.projectAnalyzer.associateProcessesWithProjects(sessionId, options)
  }

  async summarizeCurrentDevEnvironment(
    sessionId: string,
    options: SystemDevEnvironmentSummaryOptions = {}
  ): Promise<SystemDevEnvironmentSummary> {
    return this.devEnvironmentAnalyzer.summarizeCurrentDevEnvironment(sessionId, options)
  }

  async diagnoseDevRuntime(
    sessionId: string,
    options: SystemDevRuntimeDiagnosisOptions = {}
  ): Promise<SystemDevRuntimeDiagnosis> {
    return this.devEnvironmentAnalyzer.diagnoseDevRuntime(sessionId, options)
  }

  listCommandRuns(options?: SystemCommandRunQueryOptions): SystemCommandRunRecord[] {
    return this.runtimeResourceFacade.listCommandRuns(options)
  }

  async listBackgroundTasks(
    options?: SystemBackgroundTaskQueryOptions
  ): Promise<SystemBackgroundTaskRecord[]> {
    return this.runtimeResourceFacade.listBackgroundTasks(options)
  }

  async globalSearch(
    sessionId: string,
    options: SystemGlobalSearchOptions
  ): Promise<SystemGlobalSearchResult> {
    return this.globalSearchAnalyzer.globalSearch(sessionId, options)
  }

  async refreshShellEnvironment(): Promise<SystemShellEnvironmentRefreshResult> {
    return this.environmentAnalyzer.refreshShellEnvironment()
  }

  async getSystemToolPromptHints(): Promise<SystemToolPromptHint[]> {
    return this.environmentAnalyzer.getSystemToolPromptHints()
  }

  createSystemToolInstallSuggestion(input: {
    command: string
    reason: string
    scope: 'workspace' | 'system'
  }): SystemToolInstallSuggestion | null {
    return this.environmentAnalyzer.createSystemToolInstallSuggestion(input)
  }

  async installSystemTool(request: SystemToolInstallRequest): Promise<SystemToolInstallResult> {
    return this.environmentAnalyzer.installSystemTool(request)
  }

  async inspectEnvironment(
    sessionId: string,
    commands?: string[]
  ): Promise<SystemEnvironmentInspection> {
    return this.environmentAnalyzer.inspectEnvironment(sessionId, commands)
  }
}

export { SystemDomainService }
