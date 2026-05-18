import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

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

import type { ConfigStore } from '../../config/Store'
import type { WorkspaceDomainService, WorkspaceRootService } from '../../workspace/domain'
import type { BackgroundTasks } from '../storage/commands/BackgroundTasks'
import type { CommandJournal } from '../storage/commands/Journal'
import type { PortStore } from '../storage/process/Ports'
import type { ProcessStore } from '../storage/process/Processes'
import type {
  ProjectDiscovery,
  ProjectDiscoveryCandidate,
} from '../storage/Projects'

import {
  createSystemActiveProjectInference,
  createSystemProcessProjectAssociation,
  createSystemRecentProjectEntry,
  isSystemPathWithinProject,
  sortSystemRecentProjects,
  suggestSystemProjectNextStep,
} from './ProjectScoring'

/** 项目分析的一次性快照，避免多个派生结果重复扫描系统状态。 */
interface ProjectAnalysisSnapshot {
  discoveredProjects: SystemDiscoveredProject[]
  commandRuns: SystemCommandRunRecord[]
  backgroundTasks: SystemBackgroundTaskRecord[]
  openPorts: Nullable<SystemOpenPortInfo[]>
  processes: Nullable<SystemProcessInfo[]>
  workspaceRoots: string[]
  gitStatusByRootPath: Map<string, Nullable<WorkspaceGitStatusResult>>
  changedFilesByRootPath: Map<string, WorkspaceGitFileStatusEntry[]>
}

/** 构造项目分析快照时可按场景选择要采集的系统信号。 */
interface BuildProjectAnalysisSnapshotOptions {
  discoveryOptions: SystemProjectDiscoveryOptions
  commandRunLimit?: number
  backgroundTaskLimit?: number
  includeOpenPorts?: boolean
  openPortLimit?: number
  processQuery?: LooseOptional<SystemProcessQueryOptions>
}

/**
 * 系统项目分析器。
 *
 * 负责发现项目、推断最近/活跃项目、构建项目上下文，并把进程/端口/后台任务关联到项目。
 * 这里的核心思想是先构造 ProjectAnalysisSnapshot，再在快照上派生不同视图，减少重复 IO。
 */
class ProjectAnalyzer {
  private readonly log = Log.tag('ProjectAnalyzer')

  constructor(
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly workspaceDomainService: WorkspaceDomainService,
    private readonly projects: ProjectDiscovery,
    private readonly ports: PortStore,
    private readonly processes: ProcessStore,
    private readonly systemBackgroundTaskStore: BackgroundTasks,
    private readonly systemCommandJournalStore: CommandJournal,
    private readonly configStore: ConfigStore
  ) {}

  /** 扫描并补全项目基本信息。 */
  public async discoverProjects(
    sessionId: string,
    options?: SystemProjectDiscoveryOptions
  ): Promise<SystemDiscoveredProject[]> {
    const candidates = await this.projects.discoverProjects(
      this.resolveDiscoveryOptions(sessionId, options)
    )

    // discovery store 只知道候选路径；hydrate 阶段会进入该 root 读取 package/scripts/Git 等信息。
    return Promise.all(
      candidates.map((candidate) => this.hydrateDiscoveredProject(sessionId, candidate))
    )
  }

  /** 强制刷新项目发现缓存，并返回本次扫描摘要。 */
  public async rescanProjectDiscovery(sessionId: string): Promise<SystemProjectRescanResult> {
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

  /**
   * 列出最近项目。
   *
   * 最近程度不是单纯 mtime，而是综合工作区 root、命令记录、后台任务、Git 状态等信号排序。
   */
  public async listRecentProjects(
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

  /** 推断当前最可能的活跃项目。 */
  public async inferActiveProject(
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

  /** 获取某个项目的运行上下文；未指定 path 时会先推断活跃项目。 */
  public async getProjectContext(
    sessionId: string,
    options: SystemProjectContextOptions = {}
  ): Promise<Nullable<SystemProjectContextSummary>> {
    const project = await this.resolveProjectForContext(sessionId, options)
    if (!project) {
      return null
    }

    return this.buildProjectContextFromProject(sessionId, project)
  }

  /**
   * 将系统进程关联到已发现项目。
   *
   * 会同时采集进程 cwd、监听端口和后台任务，按路径/端口/pid 等线索计算匹配置信度。
   */
  public async associateProcessesWithProjects(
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

  /**
   * 构造项目分析快照。
   *
   * 这是最近项目、活跃项目、项目上下文、进程关联共用的数据底座；
   * 根据调用方选项决定是否采集端口和进程，避免无谓开销。
   */
  public async buildProjectAnalysisSnapshot(
    sessionId: string,
    options: BuildProjectAnalysisSnapshotOptions
  ): Promise<ProjectAnalysisSnapshot> {
    const [discoveredProjects, backgroundTasks, openPorts, processes] = await Promise.all([
      this.discoverProjects(sessionId, options.discoveryOptions),
      this.systemBackgroundTaskStore.listBackgroundTasks({
        limit: options.backgroundTaskLimit ?? 100,
      }),
      options.includeOpenPorts
        ? this.ports.listOpenPorts({
            includeCwd: true,
            limit: options.openPortLimit ?? 200,
          })
        : Promise.resolve(null),
      options.processQuery
        ? this.processes.listProcesses(options.processQuery)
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
      // Git 查询按 repo root 缓存，因为多个项目候选可能落在同一个仓库里。
      gitStatusByRootPath: new Map<string, Nullable<WorkspaceGitStatusResult>>(),
      changedFilesByRootPath: new Map<string, WorkspaceGitFileStatusEntry[]>(),
    }
  }

  /** 基于快照生成最近项目列表。 */
  public async buildRecentProjectsFromSnapshot(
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

  /** 基于最近项目排序结果生成活跃项目推断。 */
  public createActiveProjectInference(
    recentProjects: SystemRecentProjectEntry[]
  ): SystemActiveProjectInference {
    return createSystemActiveProjectInference(recentProjects)
  }

  /**
   * 构建单个项目上下文摘要。
   *
   * 关联信号包括 Git 状态、变更文件、后台任务、监听端口、最近命令和失败命令。
   */
  public async buildProjectContextFromProject(
    sessionId: string,
    project: Nullable<SystemDiscoveredProject>,
    snapshot?: ProjectAnalysisSnapshot
  ): Promise<Nullable<SystemProjectContextSummary>> {
    if (!project) {
      return null
    }

    const openPorts =
      snapshot?.openPorts ??
      (await this.ports.listOpenPorts({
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

  /** 从快照中生成进程与项目的关联列表。 */
  public buildProcessProjectAssociationsFromSnapshot(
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
      .filter((association) => options.includeUnmatched || association.project != null)
      .sort(
        (left, right) =>
          right.confidence - left.confidence ||
          right.ports.length - left.ports.length ||
          right.process.cpuPercent - left.process.cpuPercent ||
          right.process.memoryBytes - left.process.memoryBytes
      )
      .slice(0, limit)
  }

  /**
   * 解析要查看上下文的项目。
   *
   * path 存在时优先使用显式路径；否则根据快照或实时推断当前活跃项目。
   */
  public async resolveProjectForContext(
    sessionId: string,
    options: SystemProjectContextOptions,
    snapshot?: ProjectAnalysisSnapshot
  ): Promise<Nullable<SystemDiscoveredProject>> {
    if (options.path?.trim()) {
      const resolvedPath = this.resolveProjectPath(sessionId, options.path)
      const snapshotProject = snapshot?.discoveredProjects.find(
        (project) => project.path === resolvedPath
      )
      if (snapshotProject) {
        return snapshotProject
      }

      const candidates = await this.projects.discoverProjects({
        rootPaths: [resolvedPath],
        maxDepth: 0,
        limit: 1,
        refresh: true,
      })
      // 显式路径不一定能被 marker 扫描识别，失败时构造一个兜底项目候选。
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

  /** 将用户传入的项目路径解析成绝对路径。 */
  public resolveProjectPath(sessionId: string, path: string): string {
    if (isAbsolute(path)) {
      return resolve(path)
    }

    const activeRoot = this.workspaceRootService.getActiveRootPath(sessionId)
    return activeRoot ? resolve(activeRoot, path) : resolve(homedir(), path)
  }

  /** 判断某个路径是否属于项目目录。 */
  public isPathWithinProject(projectPath: string, candidatePath: Nullable<string>): boolean {
    return isSystemPathWithinProject(projectPath, candidatePath)
  }

  /** 合并用户选项、系统配置和 session 工作区 root，形成项目扫描参数。 */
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
      rootPaths:
        options?.rootPaths && !options.rootPaths.isEmpty
          ? options.rootPaths
          : !projectDiscoveryConfig.scanRoots.isEmpty
            ? projectDiscoveryConfig.scanRoots
            : !workspaceRoots.isEmpty
              ? workspaceRoots
              : undefined,
      maxDepth: options?.maxDepth ?? projectDiscoveryConfig.maxDepth,
      excludeNames:
        options?.excludeNames && !options.excludeNames.isEmpty
          ? options.excludeNames
          : projectDiscoveryConfig.excludeNames,
    }
  }

  /** 读取项目 Git 状态，并按 Git root 缓存在快照里。 */
  private async getGitStatusForProject(
    sessionId: string,
    project: SystemDiscoveredProject,
    snapshot?: ProjectAnalysisSnapshot
  ): Promise<Nullable<WorkspaceGitStatusResult>> {
    const gitRootPath = this.getGitRootPathForProject(project)
    if (!gitRootPath) {
      return null
    }

    const cache = snapshot?.gitStatusByRootPath
    if (cache?.has(gitRootPath)) {
      return (<T,>(value: T) => (isPresent(value) ? value : null))(cache.get(gitRootPath))
    }

    const gitStatus = await this.workspaceRootService.runWithRootOverride(
      sessionId,
      gitRootPath,
      async () => {
        try {
          return await this.workspaceDomainService.getGitStatus()
        } catch (error) {
          this.log.debug('读取项目 Git 状态失败', {
            projectRoot: project.path,
            gitRootPath,
            error,
          })
          return null
        }
      }
    )

    cache?.set(gitRootPath, gitStatus)
    return gitStatus
  }

  /** 读取项目变更文件列表，并按 Git root 缓存在快照里。 */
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
        } catch (error) {
          this.log.debug('读取项目变更文件失败', {
            projectRoot: project.path,
            gitRootPath,
            error,
          })
          return []
        }
      }
    )

    cache?.set(gitRootPath, changedFiles)
    return changedFiles
  }

  /** 项目有 repoRoot 时优先使用 repoRoot，否则使用项目路径。 */
  private getGitRootPathForProject(
    project: Pick<SystemDiscoveredProject, 'hasGit' | 'repoRoot' | 'path'>
  ): Nullable<string> {
    if (!project.hasGit) {
      return null
    }

    return project.repoRoot ?? project.path
  }

  /** 补全 discovery candidate 的项目画像。 */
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
      name: projectInfo.name ?? candidate.name,
      projectKinds: [projectInfo.framework, projectInfo.language].filter(Boolean) as string[],
      markers: [],
      packageManager: projectInfo.packageManager,
      packageName: projectInfo.name || undefined,
      scripts: projectInfo.scripts,
      hasGit: candidate.hasGit,
      repoRoot: candidate.repoRoot,
      lastModifiedAt: candidate.lastModifiedAt,
      confidence: this.computeDiscoveryConfidence(
        candidate.hasGit,
        projectInfo.hasTests || projectInfo.hasBuild ? 1 : 0
      ),
    }
  }

  /** 显式路径没有 marker 时，用目录名和最近 Git root 构造兜底候选。 */
  private createFallbackProjectCandidate(resolvedPath: string): ProjectDiscoveryCandidate {
    const repoRoot = this.findNearestGitRoot(resolvedPath)

    return {
      path: resolvedPath,
      name: basename(resolvedPath),
      hasGit: repoRoot != null,
      repoRoot,
      lastModifiedAt: null,
    }
  }

  /** 向上查找最近的 .git 目录。 */
  private findNearestGitRoot(path: string): Nullable<string> {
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

  /** 根据 Git 和项目类型 marker 计算发现置信度。 */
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

  /** 读取系统配置里的项目发现参数。 */
  private getProjectDiscoveryConfig(): SystemProjectDiscoveryConfig {
    return this.configStore.store.system.projectDiscovery
  }
}

export { ProjectAnalyzer, ProjectAnalyzer as SystemProjectAnalyzer }
export type { BuildProjectAnalysisSnapshotOptions, ProjectAnalysisSnapshot }
