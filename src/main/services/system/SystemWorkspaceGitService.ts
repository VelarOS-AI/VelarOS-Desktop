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

class SystemWorkspaceGitService {
  private readonly branchService: SystemGitBranchService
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

  async switchWorkspaceGitBranch(
    sessionId: string,
    branch: string,
    createBranch = false,
    locale: AppLocale = 'zh-CN'
  ): Promise<SystemWorkspaceGitSwitchBranchResult> {
    const activeRoot = this.getActiveUserWorkspaceRoot(sessionId, '当前没有可切换分支的 Git 工作区。')
    return this.branchService.switchWorkspaceGitBranch(
      activeRoot,
      sessionId,
      branch,
      createBranch,
      locale
    )
  }

  async createWorkspaceGitBranch(
    sessionId: string,
    branch: string
  ): Promise<SystemWorkspaceGitCreateBranchResult> {
    const activeRoot = this.getActiveUserWorkspaceRoot(sessionId, '当前没有可创建分支的 Git 工作区。')
    return this.branchService.createWorkspaceGitBranch(activeRoot, sessionId, branch)
  }

  async performWorkspaceGitAction(
    sessionId: string,
    action: WorkspaceGitRemoteAction
  ): Promise<SystemWorkspaceGitActionResult> {
    const activeRoot = this.getActiveUserWorkspaceRoot(sessionId, '当前没有可执行 Git 操作的工作区。')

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
