import type { WorkspaceRootServiceApi } from '@main/platform/application/services/WorkspaceRootService'
import type { AppLocale } from '@velaros-ai/agent/protocol'
import { AppError } from '@velaros-ai/core/error'
import type {
  ProjectGitCommitResult,
  ProjectGitRestoreResult,
  ProjectRootEntry,
} from '@velaros-ai/project'

import {
  type DesktopProjectGitCreateBranchResult,
  type DesktopProjectGitSummary,
  type DesktopProjectGitSwitchBranchResult,
} from '@velaros/ipc'

import type { WorkspaceDomainService } from '../domain'

import { CommitSubjectMaxChars } from './ProjectGitMessage'

/** 切分支前自动保存提交的快照，之后切回该分支时尝试还原回工作区。 */
interface GitAutoSwitchSnapshot {
  commitSha: string
}

/**
 * Project Git 分支服务。
 *
 * 封装分支切换/创建时的附加语义：如果当前分支有未提交改动，切换前自动提交；
 * 等用户切回原分支且工作区干净时，再把该自动提交 reset 回工作区。
 */
class ProjectGitBranchService {
  // key = rootPath + NUL + branch，避免不同仓库/分支的自动保存记录互相覆盖。
  private readonly gitAutoSwitchSnapshots = new Map<string, GitAutoSwitchSnapshot>()

  constructor(
    private readonly workspaceRootService: WorkspaceRootServiceApi,
    private readonly workspaceDomainService: WorkspaceDomainService,
    private readonly getProjectGitSummary: (sessionId: string) => Promise<DesktopProjectGitSummary>
  ) {}

  /**
   * 切换或创建并切换分支。
   *
   * 如果当前分支不干净，会先自动提交当前改动，保存 commitSha；
   * 切换完成后再检查目标分支是否存在之前的自动保存快照，满足条件时还原。
   */
  public async switchProjectGitBranch(
    activeRoot: ProjectRootEntry,
    sessionId: string,
    branch: string,
    createBranch = false,
    startPoint?: string,
    locale: AppLocale = 'zh-CN'
  ): Promise<DesktopProjectGitSwitchBranchResult> {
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
    let autoCommit: Nullable<ProjectGitCommitResult> = null
    let restoredAutoCommit: Nullable<ProjectGitRestoreResult> = null

    if (!previousBranch) {
      throw new AppError('VALIDATION', '当前 Git 工作区没有可识别的本地分支。')
    }

    const branchExists = branches.some(
      (entry) => entry.kind !== 'remote' && entry.name === targetBranch
    )
    if (createBranch && branchExists) {
      throw new AppError('VALIDATION', `本地分支已存在：${targetBranch}`)
    }

    if (!createBranch && !branchExists) {
      throw new AppError('VALIDATION', `找不到本地分支：${targetBranch}`)
    }
    if (startPoint && !branches.some((entry) => entry.name === startPoint)) {
      throw new AppError('VALIDATION', `找不到分支起点：${startPoint}`)
    }

    if (createBranch || previousBranch !== targetBranch) {
      if (!beforeStatus.isClean) {
        // 自动提交是为了保证 git switch 不被工作区改动阻塞，同时保留可回退信息。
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
          startPoint,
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
      summary: await this.getProjectGitSummary(sessionId),
    }
  }

  /** 创建本地分支，但保持当前分支不变。 */
  public async createProjectGitBranch(
    activeRoot: ProjectRootEntry,
    sessionId: string,
    branch: string
  ): Promise<DesktopProjectGitCreateBranchResult> {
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
      summary: await this.getProjectGitSummary(sessionId),
    }
  }

  /**
   * 如果当前分支存在自动保存快照，则尝试还原。
   *
   * 只有当前仍在目标分支且工作区干净时才会 reset 自动提交，避免覆盖用户后续修改。
   */
  private async restoreGitAutoSwitchSnapshotIfCurrent(
    sessionId: string,
    rootPath: string,
    branch: string
  ): Promise<Nullable<ProjectGitRestoreResult>> {
    const snapshotKey = this.getGitAutoSwitchSnapshotKey(rootPath, branch)
    const snapshot = this.gitAutoSwitchSnapshots.get(snapshotKey)
    if (!snapshot) return null

    const restored = await this.workspaceRootService.runWithSessionContext(sessionId, async () => {
      const status = await this.workspaceDomainService.getGitStatus()
      if (status.branch !== branch || !status.isClean) return null

      return this.workspaceDomainService.restoreGitCommitToWorkingTree(snapshot.commitSha)
    })

    this.gitAutoSwitchSnapshots.delete(snapshotKey)
    return restored
  }

  /** 构造自动保存快照 key。 */
  private getGitAutoSwitchSnapshotKey(rootPath: string, branch: string): string {
    return `${rootPath}\0${branch}`
  }

  /** 构造切分支前自动保存提交信息，并限制在 Git subject 长度内。 */
  private buildGitSwitchAutoCommitMessage(
    previousBranch: string,
    targetBranch: string,
    locale: AppLocale
  ): string {
    const message =
      locale === 'zh-CN'
        ? `切换到 ${targetBranch} 前自动保存 ${previousBranch}`
        : `Auto-save ${previousBranch} before switching to ${targetBranch}`

    return message.length <= CommitSubjectMaxChars
      ? message
      : `${message.slice(0, CommitSubjectMaxChars - 3).trimEnd()}...`
  }
}

export { ProjectGitBranchService }
