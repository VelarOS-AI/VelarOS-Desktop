import { AppError } from '@shared/error'
import type {
  AppLocale,
  SystemWorkspaceGitCreateBranchResult,
  SystemWorkspaceGitSummary,
  SystemWorkspaceGitSwitchBranchResult,
  WorkspaceGitCommitResult,
  WorkspaceGitRestoreResult,
  WorkspaceRootEntry,
} from '@shared/types'
import { WorkspaceDomainService, WorkspaceRootService } from '../../domain/workspace'
import { GitCommitMessageSubjectMaxChars } from './SystemGitCommitMessageGenerator'

interface GitAutoSwitchSnapshot {
  commitSha: string
}

class SystemGitBranchService {
  private readonly gitAutoSwitchSnapshots = new Map<string, GitAutoSwitchSnapshot>()

  constructor(
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly workspaceDomainService: WorkspaceDomainService,
    private readonly getWorkspaceGitSummary: (sessionId: string) => Promise<SystemWorkspaceGitSummary>
  ) {}

  async switchWorkspaceGitBranch(
    activeRoot: WorkspaceRootEntry,
    sessionId: string,
    branch: string,
    createBranch = false,
    locale: AppLocale = 'zh-CN'
  ): Promise<SystemWorkspaceGitSwitchBranchResult> {
    const targetBranch = branch.trim()
    if (!targetBranch) {
      throw new AppError('VALIDATION', '请选择要切换的 Git 分支。')
    }

    const { beforeStatus, branches } = await this.workspaceRootService.runWithSessionContext(
      sessionId,
      async () => ({
        beforeStatus: await this.workspaceDomainService.getGitStatus(),
        branches: await this.workspaceDomainService.listGitBranches(),
      })
    )
    const previousBranch = beforeStatus.branch
    let autoCommit: WorkspaceGitCommitResult | null = null
    let restoredAutoCommit: WorkspaceGitRestoreResult | null = null

    if (!previousBranch) {
      throw new AppError('VALIDATION', '当前 Git 工作区没有可识别的本地分支。')
    }

    const branchExists = branches.some((entry) => entry.name === targetBranch)
    if (createBranch && branchExists) {
      throw new AppError('VALIDATION', `本地分支已存在：${targetBranch}`)
    }

    if (!createBranch && !branchExists) {
      throw new AppError('VALIDATION', `找不到本地分支：${targetBranch}`)
    }

    if (createBranch || previousBranch !== targetBranch) {
      if (!beforeStatus.isClean) {
        autoCommit = await this.workspaceRootService.runWithSessionContext(sessionId, () =>
          this.workspaceDomainService.commitAllGitChanges(
            this.buildGitSwitchAutoCommitMessage(previousBranch, targetBranch, locale)
          )
        )
        this.gitAutoSwitchSnapshots.set(
          this.getGitAutoSwitchSnapshotKey(activeRoot.path, previousBranch),
          {
            commitSha: autoCommit.commitSha,
          }
        )
      }

      await this.workspaceRootService.runWithSessionContext(sessionId, () =>
        this.workspaceDomainService.switchGitBranch(targetBranch, {
          create: createBranch,
        })
      )
    }

    restoredAutoCommit = await this.restoreGitAutoSwitchSnapshotIfCurrent(
      sessionId,
      activeRoot.path,
      targetBranch
    )

    return {
      rootPath: activeRoot.path,
      previousBranch,
      branch: targetBranch,
      autoCommit,
      restoredAutoCommit,
      summary: await this.getWorkspaceGitSummary(sessionId),
    }
  }

  async createWorkspaceGitBranch(
    activeRoot: WorkspaceRootEntry,
    sessionId: string,
    branch: string
  ): Promise<SystemWorkspaceGitCreateBranchResult> {
    const targetBranch = branch.trim()
    if (!targetBranch) {
      throw new AppError('VALIDATION', '请输入要创建的 Git 分支。')
    }

    const currentStatus = await this.workspaceRootService.runWithSessionContext(sessionId, () =>
      this.workspaceDomainService.getGitStatus()
    )

    await this.workspaceRootService.runWithSessionContext(sessionId, () =>
      this.workspaceDomainService.createGitBranch(targetBranch)
    )

    return {
      rootPath: activeRoot.path,
      currentBranch: currentStatus.branch,
      branch: targetBranch,
      summary: await this.getWorkspaceGitSummary(sessionId),
    }
  }

  private async restoreGitAutoSwitchSnapshotIfCurrent(
    sessionId: string,
    rootPath: string,
    branch: string
  ): Promise<WorkspaceGitRestoreResult | null> {
    const snapshotKey = this.getGitAutoSwitchSnapshotKey(rootPath, branch)
    const snapshot = this.gitAutoSwitchSnapshots.get(snapshotKey)
    if (!snapshot) {
      return null
    }

    const restored = await this.workspaceRootService.runWithSessionContext(sessionId, async () => {
      const status = await this.workspaceDomainService.getGitStatus()
      if (status.branch !== branch || !status.isClean) {
        return null
      }

      return this.workspaceDomainService.restoreGitCommitToWorkingTree(snapshot.commitSha)
    })

    this.gitAutoSwitchSnapshots.delete(snapshotKey)
    return restored
  }

  private getGitAutoSwitchSnapshotKey(rootPath: string, branch: string): string {
    return `${rootPath}\0${branch}`
  }

  private buildGitSwitchAutoCommitMessage(
    previousBranch: string,
    targetBranch: string,
    locale: AppLocale
  ): string {
    const message =
      locale === 'zh-CN'
        ? `切换到 ${targetBranch} 前自动保存 ${previousBranch}`
        : `Auto-save ${previousBranch} before switching to ${targetBranch}`

    return message.length <= GitCommitMessageSubjectMaxChars
      ? message
      : `${message.slice(0, GitCommitMessageSubjectMaxChars - 3).trimEnd()}...`
  }
}

export { SystemGitBranchService }
