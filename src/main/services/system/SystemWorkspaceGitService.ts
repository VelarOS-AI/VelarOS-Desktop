import { AppError } from '@shared/error'
import type {
  AppLocale,
  SystemWorkspaceGitActionResult,
  SystemWorkspaceGitCommitMessageRequest,
  SystemWorkspaceGitCommitMessageResult,
  SystemWorkspaceGitCommitResult,
  SystemWorkspaceGitCreateBranchResult,
  SystemWorkspaceGitDiffRequest,
  SystemWorkspaceGitDiffResult,
  SystemWorkspaceGitFileActionRequest,
  SystemWorkspaceGitFileActionResult,
  SystemWorkspaceGitLogRequest,
  SystemWorkspaceGitLogResult,
  SystemWorkspaceGitSummary,
  SystemWorkspaceGitSwitchBranchResult,
  WorkspaceGitRemoteAction,
} from '@shared/types'
import { SystemDomainService } from '../../domain/system'
import { WorkspaceDomainService, WorkspaceRootService } from '../../domain/workspace'
import type { ConfigService } from '../config/ConfigService'
import { SystemGitBranchService } from './SystemGitBranchService'
import { SystemGitCommitMessageGenerator } from './SystemGitCommitMessageGenerator'

/**
 * 工作区 Git 应用服务。
 *
 * 这里负责把系统 UI 的 Git 操作套上 session/active root 校验，再转给 WorkspaceDomainService。
 * 分支切换和提交信息生成的复杂逻辑拆到专门服务。
 */
class SystemWorkspaceGitService {
  /** 分支切换/创建，包含切分支前自动保存逻辑。 */
  private readonly branchService: SystemGitBranchService
  /** AI 提交信息生成器。 */
  private readonly commitMessageGenerator: SystemGitCommitMessageGenerator

  constructor(
    private readonly systemDomainService: SystemDomainService,
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly workspaceDomainService: WorkspaceDomainService,
    configService: ConfigService
  ) {
    this.branchService = new SystemGitBranchService(
      workspaceRootService,
      workspaceDomainService,
      (sessionId) => this.getWorkspaceGitSummary(sessionId)
    )
    this.commitMessageGenerator = new SystemGitCommitMessageGenerator(
      workspaceRootService,
      workspaceDomainService,
      configService
    )
  }

  /**
   * 获取当前活动工作区 Git 摘要。
   *
   * 非用户 root、不存在 root 或非 Git 仓库都会返回 repository=false，而不是抛给 UI。
   */
  async getWorkspaceGitSummary(sessionId: string): Promise<SystemWorkspaceGitSummary> {
    const overview = this.systemDomainService.getOverview(sessionId)
    const activeRoot =
      overview.workspaceRoots.find((root) => root.path === overview.activeWorkspaceRoot) ?? null
    const emptyLineStats = {
      additions: 0,
      deletions: 0,
      changedFiles: 0,
      binaryFiles: 0,
    }

    if (!activeRoot || activeRoot.source !== 'user' || !activeRoot.exists) {
      return {
        rootPath: overview.activeWorkspaceRoot,
        repository: false,
        checkedAt: Date.now(),
        status: null,
        branches: [],
        lineStats: emptyLineStats,
      }
    }

    try {
      const { status, branches, lineStats } = await this.workspaceRootService.runWithSessionContext(
        sessionId,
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
      // WorkspaceGitStore 会把“不是 Git 仓库”归为 VALIDATION，这里转成空摘要。
      if (appError.code === 'VALIDATION') {
        return {
          rootPath: activeRoot.path,
          repository: false,
          checkedAt: Date.now(),
          status: null,
          branches: [],
          lineStats: emptyLineStats,
        }
      }

      throw error
    }
  }

  /** 获取当前活动工作区 diff。 */
  async getWorkspaceGitDiff(
    request: SystemWorkspaceGitDiffRequest
  ): Promise<SystemWorkspaceGitDiffResult> {
    const activeRoot = this.getActiveUserWorkspaceRoot(
      request.sessionId,
      '当前没有可查看 Diff 的 Git 工作区。'
    )

    const diff = await this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.getGitDiff({
        commitSha: request.commitSha,
        path: request.path,
        staged: request.staged,
        maxChars: request.maxChars,
      })
    )

    return {
      rootPath: activeRoot.path,
      ...diff,
    }
  }

  /** 获取当前活动工作区提交历史。 */
  async getWorkspaceGitLog(
    request: SystemWorkspaceGitLogRequest
  ): Promise<SystemWorkspaceGitLogResult> {
    const activeRoot = this.getActiveUserWorkspaceRoot(
      request.sessionId,
      '当前没有可查看日志的 Git 工作区。'
    )

    const commits = await this.workspaceRootService.runWithSessionContext(request.sessionId, () =>
      this.workspaceDomainService.listGitCommits({
        branch: request.branch,
        limit: request.limit,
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
   * message 为空时会先尝试 AI 生成；如果生成失败，WorkspaceGitStore 会使用自身兜底提交信息。
   */
  async commitWorkspaceGitChanges(
    sessionId: string,
    locale: AppLocale = 'zh-CN',
    message?: string,
    paths?: readonly string[]
  ): Promise<SystemWorkspaceGitCommitResult> {
    const activeRoot = this.getActiveUserWorkspaceRoot(sessionId, '当前没有可提交的 Git 工作区。')
    const commitMessage =
      message?.trim() || (await this.commitMessageGenerator.generate(sessionId, locale, paths))
    const commit = await this.workspaceRootService.runWithSessionContext(sessionId, () =>
      this.workspaceDomainService.commitAllGitChanges(commitMessage ?? undefined, paths)
    )

    return {
      rootPath: activeRoot.path,
      commit,
      summary: await this.getWorkspaceGitSummary(sessionId),
    }
  }

  /** 只生成提交信息，不真正提交。 */
  async getWorkspaceGitCommitMessage(
    request: SystemWorkspaceGitCommitMessageRequest
  ): Promise<SystemWorkspaceGitCommitMessageResult> {
    const activeRoot = this.getActiveUserWorkspaceRoot(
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
  async performWorkspaceGitFileAction(
    request: SystemWorkspaceGitFileActionRequest
  ): Promise<SystemWorkspaceGitFileActionResult> {
    const activeRoot = this.getActiveUserWorkspaceRoot(
      request.sessionId,
      '当前没有可执行文件操作的 Git 工作区。'
    )

    const fileAction = await this.workspaceRootService.runWithSessionContext(
      request.sessionId,
      () => this.workspaceDomainService.performGitFileAction(request.path, request.action)
    )

    return {
      rootPath: activeRoot.path,
      fileAction,
      summary: await this.getWorkspaceGitSummary(request.sessionId),
    }
  }

  /** 切换或创建并切换分支。 */
  async switchWorkspaceGitBranch(
    sessionId: string,
    branch: string,
    createBranch = false,
    locale: AppLocale = 'zh-CN'
  ): Promise<SystemWorkspaceGitSwitchBranchResult> {
    const activeRoot = this.getActiveUserWorkspaceRoot(
      sessionId,
      '当前没有可切换分支的 Git 工作区。'
    )
    return this.branchService.switchWorkspaceGitBranch(
      activeRoot,
      sessionId,
      branch,
      createBranch,
      locale
    )
  }

  /** 创建分支但不切换。 */
  async createWorkspaceGitBranch(
    sessionId: string,
    branch: string
  ): Promise<SystemWorkspaceGitCreateBranchResult> {
    const activeRoot = this.getActiveUserWorkspaceRoot(
      sessionId,
      '当前没有可创建分支的 Git 工作区。'
    )
    return this.branchService.createWorkspaceGitBranch(activeRoot, sessionId, branch)
  }

  /** 执行远程相关 Git 操作，例如 update/pull 或 upload/push。 */
  async performWorkspaceGitAction(
    sessionId: string,
    action: WorkspaceGitRemoteAction
  ): Promise<SystemWorkspaceGitActionResult> {
    const activeRoot = this.getActiveUserWorkspaceRoot(
      sessionId,
      '当前没有可执行 Git 操作的工作区。'
    )

    const result = await this.workspaceRootService.runWithSessionContext(sessionId, () => {
      switch (action) {
        case 'update':
          return this.workspaceDomainService.updateCurrentGitBranch()
        case 'upload':
          return this.workspaceDomainService.uploadCurrentGitBranch()
        default:
          throw new AppError('VALIDATION', '不支持的 Git 操作。')
      }
    })

    return {
      rootPath: activeRoot.path,
      action: result,
      summary: await this.getWorkspaceGitSummary(sessionId),
    }
  }

  /** 获取当前活动用户工作区；系统/浏览器 root 不能执行普通 Git UI 操作。 */
  private getActiveUserWorkspaceRoot(sessionId: string, validationMessage: string) {
    const overview = this.systemDomainService.getOverview(sessionId)
    const activeRoot =
      overview.workspaceRoots.find((root) => root.path === overview.activeWorkspaceRoot) ?? null

    if (!activeRoot || activeRoot.source !== 'user' || !activeRoot.exists) {
      throw new AppError('VALIDATION', validationMessage)
    }

    return activeRoot
  }
}

export { SystemWorkspaceGitService }
