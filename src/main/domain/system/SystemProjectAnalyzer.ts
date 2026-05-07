import { existsSync } from 'fs'
import { homedir } from 'os'
import { basename, dirname, isAbsolute, join, resolve } from 'path'
import type {
  SystemActiveProjectInference,
  SystemBackgroundTaskRecord,
  SystemCommandRunRecord,
  SystemDiscoveredProject,
  SystemOpenPortInfo,
  SystemProcessInfo,
  SystemProcessProjectAssociation,
  SystemProcessProjectAssociationOptions,
  SystemProcessQueryOptions,
  SystemProjectContextOptions,
  SystemProjectContextSummary,
  SystemProjectDiscoveryConfig,
  SystemProjectDiscoveryOptions,
  SystemProjectRescanResult,
  SystemRecentProjectEntry,
  WorkspaceGitFileStatusEntry,
  WorkspaceGitStatusResult,
} from '@shared/types'
import type { ConfigStore } from '../../storage/config/ConfigStore'
import type { WorkspaceDomainService, WorkspaceRootService } from '../workspace'
import type {
  ProjectDiscoveryCandidate,
  ProjectDiscoveryStore,
} from '../../storage/system/ProjectDiscoveryStore'
import type { SystemPortStore } from '../../storage/system/SystemPortStore'
import type { SystemProcessStore } from '../../storage/system/SystemProcessStore'
import type { SystemBackgroundTaskStore } from '../../storage/system/SystemBackgroundTaskStore'
import type { SystemCommandJournalStore } from '../../storage/system/SystemCommandJournalStore'
import {
  createSystemActiveProjectInference,
  createSystemProcessProjectAssociation,
  createSystemRecentProjectEntry,
  isSystemPathWithinProject,
  sortSystemRecentProjects,
  suggestSystemProjectNextStep,
} from './SystemProjectScoringHelper'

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

class SystemProjectAnalyzer {
  constructor(
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly workspaceDomainService: WorkspaceDomainService,
    private readonly projectDiscoveryStore: ProjectDiscoveryStore,
    private readonly systemPortStore: SystemPortStore,
    private readonly systemProcessStore: SystemProcessStore,
    private readonly systemBackgroundTaskStore: SystemBackgroundTaskStore,
    private readonly systemCommandJournalStore: SystemCommandJournalStore,
    private readonly configStore: ConfigStore
  ) {}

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

  async buildProjectAnalysisSnapshot(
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

  async buildRecentProjectsFromSnapshot(
    sessionId: string,
    snapshot: ProjectAnalysisSnapshot
  ): Promise<SystemRecentProjectEntry[]> {
    const recentProjects = await Promise.all(
      snapshot.discoveredProjects.map(async (project) =>
        createSystemRecentProjectEntry({
          project,
          commandRuns: snapshot.commandRuns,
          backgroundTasks: snapshot.backgroundTasks,
          workspaceRoots: snapshot.workspaceRoots,
          gitStatus: await this.getGitStatusForProject(sessionId, project, snapshot),
        })
      )
    )

    return sortSystemRecentProjects(recentProjects)
  }

  createActiveProjectInference(
    recentProjects: SystemRecentProjectEntry[]
  ): SystemActiveProjectInference {
    return createSystemActiveProjectInference(recentProjects)
  }

  async buildProjectContextFromProject(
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
      suggestedNextStep: suggestSystemProjectNextStep(
        gitStatus,
        relatedTasks.length,
        relatedPorts.length,
        recentFailedCommandRuns.length
      ),
    }
  }

  buildProcessProjectAssociationsFromSnapshot(
    snapshot: ProjectAnalysisSnapshot,
    options: SystemProcessProjectAssociationOptions
  ): SystemProcessProjectAssociation[] {
    const limit = Math.max(1, Math.min(options.limit ?? 20, 100))
    const processes = snapshot.processes ?? []
    const openPorts = snapshot.openPorts ?? []

    return processes
      .map((processInfo) =>
        createSystemProcessProjectAssociation({
          processInfo,
          projects: snapshot.discoveredProjects,
          ports: openPorts.filter((port) => port.pid === processInfo.pid),
          backgroundTasks: snapshot.backgroundTasks.filter(
            (task) => task.pid === processInfo.pid || task.cwd === processInfo.cwd
          ),
        })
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

  async resolveProjectForContext(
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

  resolveProjectPath(sessionId: string, path: string): string {
    if (isAbsolute(path)) {
      return resolve(path)
    }

    const activeRoot = this.workspaceRootService.getActiveRootPath(sessionId)
    return activeRoot ? resolve(activeRoot, path) : resolve(homedir(), path)
  }

  isPathWithinProject(projectPath: string, candidatePath: string | null): boolean {
    return isSystemPathWithinProject(projectPath, candidatePath)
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

  private getProjectDiscoveryConfig(): SystemProjectDiscoveryConfig {
    return this.configStore.getSystemConfig().projectDiscovery
  }
}

export { SystemProjectAnalyzer }
export type { BuildProjectAnalysisSnapshotOptions, ProjectAnalysisSnapshot }
