import { randomUUID } from 'node:crypto'

import { isEmpty, Log, toNullable } from '@velaros-ai/core'
import {
  isProjectWorkspaceRootSource,
  WorkspaceRootSource,
} from '@velaros-ai/core/constants/workspaceSpaces'
import { AppError } from '@velaros-ai/core/error'
import type {
  AppLocale,
  SystemOverview,
  SystemWorkspaceGitActionResult,
  SystemWorkspaceGitCommitMessageRequest,
  SystemWorkspaceGitCommitMessageResult,
  SystemWorkspaceGitCommitResult,
  SystemWorkspaceGitCreateBranchResult,
  SystemWorkspaceGitDiffRequest,
  SystemWorkspaceGitDiffResult,
  SystemWorkspaceGitFileActionRequest,
  SystemWorkspaceGitFileActionResult,
  SystemWorkspaceGitFileAtCommitRequest,
  SystemWorkspaceGitFileAtCommitResult,
  SystemWorkspaceGitInitializeRepositoryResult,
  SystemWorkspaceGitLineStatsSnapshot,
  SystemWorkspaceGitLogRequest,
  SystemWorkspaceGitLogResult,
  SystemWorkspaceGitSummariesResult,
  SystemWorkspaceGitSummary,
  SystemWorkspaceGitSwitchBranchResult,
  WorkspaceGitRemoteAction,
  WorkspaceGitRemoteActionOptions,
  WorkspaceRootEntry,
} from '@velaros-ai/core/types'
import type { AgentModelResolver } from '@velaros-ai/model-runtime'

import type { ConfigService } from '../../config/Service'
import { storagePathExistsSync } from '../../storage/core/FileSystem'
import type {
  CollaborationResourceKind,
  WorkspaceCollaborationCoordinator,
} from '../../workspace/collaboration'
import { type WorkspaceDomainService, type WorkspaceRootService } from '../../workspace/domain'
import { type SystemDomainService } from '../domain/Service'

import { type GitHubCliAuthProbe, isGitHubCliAuthenticated } from './GitAuthentication'
import { GitBranchService } from './GitBranch'
import { GitMessageGenerator } from './GitMessage'

const log = Log.tag('WorkspaceGitService')

/**
 * 工作区 Git 应用服务。
 *
 * 这里负责把系统 UI 的 Git 操作套上 session/active root 校验，再转给 WorkspaceDomainService。
 * 分支切换和提交信息生成的复杂逻辑拆到专门服务。
 */
class WorkspaceGitService {
  /** 分支切换/创建，包含切分支前自动保存逻辑。 */
  private readonly branchService: GitBranchService
  /** AI 提交信息生成器。 */
  private readonly commitMessageGenerator: GitMessageGenerator

  constructor(
    private readonly systemDomainService: SystemDomainService,
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly workspaceDomainService: WorkspaceDomainService,
    private readonly configService: ConfigService,
    modelResolver: AgentModelResolver,
    private readonly workspaceCollaborationCoordinator?: WorkspaceCollaborationCoordinator,
    private readonly gitHubCliAuthProbe: GitHubCliAuthProbe = isGitHubCliAuthenticated
  ) {
    this.branchService = new GitBranchService(
      workspaceRootService,
      workspaceDomainService,
      (sessionId) => this.getWorkspaceGitSummary(sessionId)
    )
    this.commitMessageGenerator = new GitMessageGenerator(
      workspaceRootService,
      workspaceDomainService,
      configService,
      modelResolver
    )
  }

  /**
   * 并行查询当前会话所有已注册项目根目录的版本控制摘要。
   * 每个根目录单独兜底，部分失败不影响其他根目录。
   * 活跃摘要从摘要列表中派生，避免重复进程通信。
   */
  public async getWorkspaceGitSummaries(
    sessionId: string
  ): Promise<SystemWorkspaceGitSummariesResult> {
    const overview = this.systemDomainService.getOverview(sessionId)
    const projectRoots = overview.workspaceRoots.filter(
      (r) => isProjectWorkspaceRootSource(r.source) && r.exists
    )
    const activeProjectRoot = this.getActiveExistingProjectWorkspaceRoot(overview)
    const rootsForSummaries =
      activeProjectRoot && !projectRoots.some((root) => root.path === activeProjectRoot.path)
        ? [activeProjectRoot, ...projectRoots]
        : projectRoots

    if (isEmpty(rootsForSummaries)) return { summaries: [], activeSummary: null }

    const summaries = await Promise.all(
      rootsForSummaries.map((root) => this.getWorkspaceGitSummaryForRoot(sessionId, root.path))
    )

    const activeProjectRootPath = toNullable(activeProjectRoot?.path)

    const activeSummary = activeProjectRootPath
      ? toNullable(summaries.find((s) => s.rootPath === activeProjectRootPath))
      : null

    return { summaries, activeSummary }
  }

  /**
   * 轻量 Git 行数统计：只跑 lineStats + 当前分支名，供 Workbench 顶栏 +/- 使用。
   */
  public async getWorkspaceGitLineStats(
    sessionId: string
  ): Promise<SystemWorkspaceGitLineStatsSnapshot> {
    const overview = this.systemDomainService.getOverview(sessionId)
    const activeRoot = this.getActiveExistingProjectWorkspaceRoot(overview)
    const emptyLineStats = { additions: 0, deletions: 0, changedFiles: 0, binaryFiles: 0 }

    if (!activeRoot)
      return {
        rootPath: overview.activeWorkspaceRoot,
        repository: false,
        checkedAt: Date.now(),
        lineStats: emptyLineStats,
        branch: null,
      }

    try {
      const { lineStats, branch } = await this.workspaceRootService.runWithRootOverride(
        sessionId,
        activeRoot.path,
        async () => ({
          lineStats: await this.workspaceDomainService.getGitLineStats(),
          branch: await this.workspaceDomainService.getGitCurrentBranch(),
        })
      )

      return {
        rootPath: activeRoot.path,
        repository: true,
        checkedAt: Date.now(),
        lineStats,
        branch,
      }
    } catch (error) {
      const appError = AppError.from(error)
      if (appError.code === 'VALIDATION')
        return {
          rootPath: activeRoot.path,
          repository: false,
          checkedAt: Date.now(),
          lineStats: emptyLineStats,
          branch: null,
        }

      throw error
    }
  }

  /**
   * 获取指定 root 路径的 Git 摘要（内部辅助，供批量查询复用）。
   */
  private async getWorkspaceGitSummaryForRoot(
    sessionId: string,
    rootPath: string
  ): Promise<SystemWorkspaceGitSummary> {
    const emptyLineStats = { additions: 0, deletions: 0, changedFiles: 0, binaryFiles: 0 }
    try {
      const { status, branches, lineStats } = await this.workspaceRootService.runWithRootOverride(
        sessionId,
        rootPath,
        async () => ({
          status: await this.workspaceDomainService.getGitStatus(),
          branches: await this.workspaceDomainService.listGitBranches(),
          lineStats: await this.workspaceDomainService.getGitLineStats(),
        })
      )
      return { rootPath, repository: true, checkedAt: Date.now(), status, branches, lineStats }
    } catch (error) {
      const appError = AppError.from(error)
      if (appError.code === 'VALIDATION')
        return {
          rootPath,
          repository: false,
          checkedAt: Date.now(),
          status: null,
          branches: [],
          lineStats: emptyLineStats,
        }
      log.debug('读取工作区 Git 摘要失败，按非仓库摘要降级', {
        rootPath,
        error: String(error),
      })
      return {
        rootPath,
        repository: false,
        checkedAt: Date.now(),
        status: null,
        branches: [],
        lineStats: emptyLineStats,
      }
    }
  }

  /**
   * 在任意绝对路径下读取 Git 摘要（runWithRootOverride），用于开发工作台 worktree 等。
   */
  public async getWorkspaceGitSummaryAtPath(
    sessionId: string,
    rootPath: string
  ): Promise<SystemWorkspaceGitSummary> {
    const trimmed = rootPath.trim()
    if (!trimmed)
      return {
        rootPath: null,
        repository: false,
        checkedAt: Date.now(),
        status: null,
        branches: [],
        lineStats: { additions: 0, deletions: 0, changedFiles: 0, binaryFiles: 0 },
      }
    return this.getWorkspaceGitSummaryForRoot(sessionId, trimmed)
  }

  /**
   * 获取当前活动工作区 Git 摘要。
   *
   * 非项目 root、不存在 root 或非 Git 仓库都会返回 repository=false，而不是抛给 UI。
   */
  public async getWorkspaceGitSummary(sessionId: string): Promise<SystemWorkspaceGitSummary> {
    const overview = this.systemDomainService.getOverview(sessionId)
    const activeRoot = this.getActiveExistingProjectWorkspaceRoot(overview)
    const emptyLineStats = {
      additions: 0,
      deletions: 0,
      changedFiles: 0,
      binaryFiles: 0,
    }

    if (!activeRoot)
      return {
        rootPath: overview.activeWorkspaceRoot,
        repository: false,
        checkedAt: Date.now(),
        status: null,
        branches: [],
        lineStats: emptyLineStats,
      }

    try {
      const { status, branches, lineStats } = await this.workspaceRootService.runWithRootOverride(
        sessionId,
        activeRoot.path,
        async () => ({
          status: await this.workspaceDomainService.getGitStatus(),
          branches: await this.workspaceDomainService.listGitBranches(),
          lineStats: await this.workspaceDomainService.getGitLineStats(),
        })
      )

      return {
        rootPath: activeRoot.path,
        repository: true,
        checkedAt: Date.now(),
        status,
        branches,
        lineStats,
      }
    } catch (error) {
      const appError = AppError.from(error)
      // GitStore 会把"不是 Git 仓库"归为 VALIDATION，这里转成空摘要。
      if (appError.code === 'VALIDATION')
        return {
          rootPath: activeRoot.path,
          repository: false,
          checkedAt: Date.now(),
          status: null,
          branches: [],
          lineStats: emptyLineStats,
        }

      throw error
    }
  }

  /** 获取当前活动工作区 diff。 */
  public async getWorkspaceGitDiff(
    request: SystemWorkspaceGitDiffRequest
  ): Promise<SystemWorkspaceGitDiffResult> {
    const rootPath = request.rootPath?.trim() ?? ''
    const activeRoot = rootPath
      ? this.getProjectWorkspaceRootAtPath(rootPath, '当前没有可查看 Diff 的 Git 工作区。')
      : this.getActiveProjectWorkspaceRoot(request.sessionId, '当前没有可查看 Diff 的 Git 工作区。')
    const loadDiff = () =>
      this.workspaceDomainService.getGitDiff({
        commitSha: request.commitSha,
        path: request.path,
        originalPath: request.originalPath,
        staged: request.staged,
        maxChars: request.maxChars,
      })
    const diff = rootPath
      ? await this.workspaceRootService.runWithRootOverride(
          request.sessionId,
          activeRoot.path,
          loadDiff
        )
      : await this.workspaceRootService.runWithSessionContext(request.sessionId, loadDiff)

    return {
      rootPath: activeRoot.path,
      ...diff,
    }
  }

  /** 读取某个提交下单个文件的完整内容。 */
  public async getWorkspaceGitFileAtCommit(
    request: SystemWorkspaceGitFileAtCommitRequest
  ): Promise<SystemWorkspaceGitFileAtCommitResult> {
    const rootPath = request.rootPath?.trim() ?? ''
    const activeRoot = rootPath
      ? this.getProjectWorkspaceRootAtPath(rootPath, '当前没有可查看的 Git 工作区。')
      : this.getActiveProjectWorkspaceRoot(request.sessionId, '当前没有可查看的 Git 工作区。')
    const loadContent = () =>
      this.workspaceDomainService.getGitFileAtCommit(request.commitSha, request.path)
    const content = rootPath
      ? await this.workspaceRootService.runWithRootOverride(
          request.sessionId,
          activeRoot.path,
          loadContent
        )
      : await this.workspaceRootService.runWithSessionContext(request.sessionId, loadContent)

    return { rootPath: activeRoot.path, content }
  }

  /** 获取当前活动工作区提交历史。 */
  public async getWorkspaceGitLog(
    request: SystemWorkspaceGitLogRequest
  ): Promise<SystemWorkspaceGitLogResult> {
    const activeRoot = this.getActiveProjectWorkspaceRoot(
      request.sessionId,
      '当前没有可查看日志的 Git 工作区。'
    )

    const commits = await this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.listGitCommits({
        branch: request.branch,
        limit: request.limit,
        path: request.path,
      })
    )

    return {
      rootPath: activeRoot.path,
      checkedAt: Date.now(),
      commits,
    }
  }

  /**
   * 提交当前工作区变更。
   *
   * message 为空时会先尝试 AI 生成；如果生成失败，GitStore 会使用自身兜底提交信息。
   */
  public async commitWorkspaceGitChanges(
    sessionId: string,
    locale: AppLocale = 'zh-CN',
    message?: string,
    paths?: readonly string[]
  ): Promise<SystemWorkspaceGitCommitResult> {
    const activeRoot = this.getActiveProjectWorkspaceRoot(
      sessionId,
      '当前没有可提交的 Git 工作区。'
    )
    const commitMessage =
      message?.trim() || (await this.commitMessageGenerator.generate(sessionId, locale, paths))
    const commit = await this.runGitMutation(
      activeRoot.path,
      sessionId,
      'git-index',
      'git commit',
      () =>
        this.workspaceRootService.runWithSessionContext(sessionId, () =>
          this.workspaceDomainService.commitAllGitChanges(commitMessage || undefined, paths)
        ),
      paths
    )

    return {
      rootPath: activeRoot.path,
      commit,
      summary: await this.getWorkspaceGitSummary(sessionId),
    }
  }

  /** 只生成提交信息，不真正提交。 */
  public async getWorkspaceGitCommitMessage(
    request: SystemWorkspaceGitCommitMessageRequest
  ): Promise<SystemWorkspaceGitCommitMessageResult> {
    const activeRoot = this.getActiveProjectWorkspaceRoot(
      request.sessionId,
      '当前没有可生成提交信息的 Git 工作区。'
    )

    return {
      rootPath: activeRoot.path,
      message: await this.commitMessageGenerator.generate(
        request.sessionId,
        request.locale ?? 'zh-CN',
        request.paths
      ),
    }
  }

  /** 对单个文件执行 stage/unstage/discard，并返回刷新后的 Git 摘要。 */
  public async performWorkspaceGitFileAction(
    request: SystemWorkspaceGitFileActionRequest
  ): Promise<SystemWorkspaceGitFileActionResult> {
    const activeRoot = this.getActiveProjectWorkspaceRoot(
      request.sessionId,
      '当前没有可执行文件操作的 Git 工作区。'
    )

    const fileAction = await this.runGitMutation(
      activeRoot.path,
      request.sessionId,
      'git-index',
      `git ${request.action} ${request.path}`,
      () =>
        this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
          this.workspaceDomainService.performGitFileAction(request.path, request.action)
        ),
      [request.path]
    )

    return {
      rootPath: activeRoot.path,
      fileAction,
      summary: await this.getWorkspaceGitSummary(request.sessionId),
    }
  }

  /** 初始化当前活动工作区为 Git 仓库，并返回刷新后的摘要。 */
  public async initializeWorkspaceGitRepository(
    sessionId: string
  ): Promise<SystemWorkspaceGitInitializeRepositoryResult> {
    const activeRoot = this.getActiveProjectWorkspaceRoot(
      sessionId,
      '当前没有可初始化 Git 仓库的工作区。'
    )

    await this.runGitMutation(activeRoot.path, sessionId, 'git-head', 'git init', () =>
      this.workspaceRootService.runWithSessionContext(sessionId, () =>
        this.workspaceDomainService.initializeGitRepository()
      )
    )

    return {
      rootPath: activeRoot.path,
      summary: await this.getWorkspaceGitSummary(sessionId),
    }
  }

  /** 切换或创建并切换分支。 */
  public async switchWorkspaceGitBranch(
    sessionId: string,
    branch: string,
    createBranch = false,
    startPoint?: string,
    locale: AppLocale = 'zh-CN'
  ): Promise<SystemWorkspaceGitSwitchBranchResult> {
    const activeRoot = this.getActiveProjectWorkspaceRoot(
      sessionId,
      '当前没有可切换分支的 Git 工作区。'
    )
    return this.runGitMutation(
      activeRoot.path,
      sessionId,
      'git-head',
      createBranch
        ? `git switch -c ${branch}${startPoint ? ` ${startPoint}` : ''}`
        : `git switch ${branch}`,
      () =>
        this.branchService.switchWorkspaceGitBranch(
          activeRoot,
          sessionId,
          branch,
          createBranch,
          startPoint,
          locale
        )
    )
  }

  /** 创建分支但不切换。 */
  public async createWorkspaceGitBranch(
    sessionId: string,
    branch: string
  ): Promise<SystemWorkspaceGitCreateBranchResult> {
    const activeRoot = this.getActiveProjectWorkspaceRoot(
      sessionId,
      '当前没有可创建分支的 Git 工作区。'
    )
    return this.runGitMutation(activeRoot.path, sessionId, 'git-head', `git branch ${branch}`, () =>
      this.branchService.createWorkspaceGitBranch(activeRoot, sessionId, branch)
    )
  }

  /** 执行远程相关 Git 操作，例如 update/pull 或 upload/push。 */
  public async performWorkspaceGitAction(
    sessionId: string,
    action: WorkspaceGitRemoteAction,
    options: WorkspaceGitRemoteActionOptions = {}
  ): Promise<SystemWorkspaceGitActionResult> {
    const activeRoot = this.getActiveProjectWorkspaceRoot(
      sessionId,
      '当前没有可执行 Git 操作的工作区。'
    )

    const remoteOptions = await this.resolveRemoteActionOptions(options)
    const result = await this.runGitMutation(
      activeRoot.path,
      sessionId,
      'git-head',
      `git ${action}`,
      () =>
        this.workspaceRootService.runWithSessionContext(sessionId, () => {
          switch (action) {
            case 'fetch':
              return this.workspaceDomainService.fetchGitRemotes(remoteOptions)
            case 'update':
              return this.workspaceDomainService.updateCurrentGitBranch(remoteOptions)
            case 'upload':
              return this.workspaceDomainService.uploadCurrentGitBranch(remoteOptions)
            default:
              throw new AppError('VALIDATION', '不支持的 Git 操作。')
          }
        })
    )

    return {
      rootPath: activeRoot.path,
      action: result,
      summary: await this.getWorkspaceGitSummary(sessionId),
    }
  }

  private async resolveRemoteActionOptions(
    options: WorkspaceGitRemoteActionOptions
  ): Promise<WorkspaceGitRemoteActionOptions> {
    const optionGithubToken = options.githubToken?.trim() ?? ''
    if (optionGithubToken) return { githubToken: optionGithubToken }

    if (await this.gitHubCliAuthProbe()) return {}

    const optionPrivateKeyPath = options.privateKeyPath?.trim() || options.sshKeyPath?.trim() || ''
    if (optionPrivateKeyPath) return { privateKeyPath: optionPrivateKeyPath }

    const globalGitConfig = this.configService.systemConfig.git
    const globalGithubToken = globalGitConfig.githubToken?.trim() ?? ''
    if (globalGithubToken) return { githubToken: globalGithubToken }

    const globalPrivateKeyPath =
      globalGitConfig.privateKeyPath?.trim() || globalGitConfig.sshKeyPath?.trim() || ''
    return globalPrivateKeyPath ? { privateKeyPath: globalPrivateKeyPath } : {}
  }

  /** 获取当前活动项目工作区；系统/浏览器 root 不能执行普通 Git UI 操作。 */
  private getActiveProjectWorkspaceRoot(sessionId: string, validationMessage: string) {
    const overview = this.systemDomainService.getOverview(sessionId)
    const activeRoot = this.getActiveExistingProjectWorkspaceRoot(overview)

    if (!activeRoot) {
      throw new AppError('VALIDATION', validationMessage)
    }

    return activeRoot
  }

  private getActiveExistingProjectWorkspaceRoot(
    overview: SystemOverview
  ): Nullable<WorkspaceRootEntry> {
    const activeRoot =
      overview.workspaceRoots.find((root) => root.path === overview.activeWorkspaceRoot) || null

    return activeRoot && isProjectWorkspaceRootSource(activeRoot.source) && activeRoot.exists
      ? activeRoot
      : this.createActiveProjectRootEntry(overview.activeWorkspaceRoot)
  }

  private createActiveProjectRootEntry(path: Nullable<string>): Nullable<WorkspaceRootEntry> {
    if (!path || !storagePathExistsSync(path)) return null

    return {
      path,
      active: true,
      exists: true,
      removable: false,
      source: WorkspaceRootSource.Project,
    }
  }

  private getProjectWorkspaceRootAtPath(
    rootPath: string,
    validationMessage: string
  ): WorkspaceRootEntry {
    const activeRoot = this.createActiveProjectRootEntry(rootPath)

    if (!activeRoot) {
      throw new AppError('VALIDATION', validationMessage)
    }

    return activeRoot
  }

  private async runGitMutation<T>(
    rootPath: string,
    sessionId: string,
    resourceKind: CollaborationResourceKind,
    operation: string,
    action: () => Promise<T>,
    paths?: readonly string[]
  ): Promise<T> {
    if (!this.workspaceCollaborationCoordinator) return action()

    const actor = this.workspaceCollaborationCoordinator.registerActor({
      actorId: `git-ui:${sessionId}:${randomUUID()}`,
      kind: 'git-ui',
      rootPath,
      sessionId,
      status: 'mutating',
      summary: operation,
    })

    try {
      return await this.workspaceCollaborationCoordinator.withLease(
        {
          actorId: actor.actorId,
          rootPath,
          resourceKind,
          operation,
          paths,
        },
        action
      )
    } finally {
      actor.complete()
    }
  }
}

export { WorkspaceGitService }
