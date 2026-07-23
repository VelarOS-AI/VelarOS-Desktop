import { readFile, stat } from 'node:fs/promises'

import { isEmpty,Log } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import type { WorkspaceGitLineStats } from '@velaros/core/types'

import type { WorkspacePaths } from '../../Paths'

import { type GitCommandRunner } from './CommandRunner'
import type { GitParser } from './Parser'

// 未跟踪文件没有 git numstat，可自行读取计数，但要限制规模避免扫到大型产物。
const MAX_UNTRACKED_LINE_STAT_BYTES = 1024 * 1024
const MAX_UNTRACKED_LINE_STAT_FILES = 100

/**
 * Git 行数统计服务。
 *
 * git diff --numstat 只能覆盖已跟踪文件；未跟踪文件需要单独读取文本内容并计算新增行数。
 * 最终把两部分合并成统一的 additions/deletions/changedFiles/binaryFiles。
 */
class GitLineStats {
  private readonly log = Log.tag('GitLineStats')

  constructor(
    private readonly gitCommandRunner: GitCommandRunner,
    private readonly gitParser: GitParser,
    private readonly workspacePaths: WorkspacePaths
  ) {}

  /** 统计整个工作区当前改动行数，包含未跟踪文件。 */
  public async getLineStats(): Promise<WorkspaceGitLineStats> {
    await this.assertRepository()
    const trackedStats = await this.getTrackedLineStats()
    const untrackedStats = await this.getUntrackedLineStats()

    return this.mergeLineStats(trackedStats, untrackedStats)
  }

  /** 只统计暂存区行数，提交结果会使用这个口径。 */
  public async getStagedLineStats(): Promise<WorkspaceGitLineStats> {
    await this.assertRepository()
    const output = await this.gitCommandRunner.runGit(['diff', '--cached', '--numstat', '--'])
    return this.gitParser.createLineStatsResult(output)
  }

  private async assertRepository(): Promise<void> {
    await this.gitCommandRunner.runGit(['rev-parse', '--is-inside-work-tree'])
  }

  /**
   * 统计已跟踪文件改动。
   *
   * 正常仓库使用 `diff HEAD`；如果还没有 HEAD（初始仓库），就合并 staged 和 working diff。
   */
  private async getTrackedLineStats(): Promise<WorkspaceGitLineStats> {
    if (!(await this.hasHeadCommit())) return this.getInitialRepositoryTrackedLineStats()

    const output = await this.gitCommandRunner.runGit(['diff', '--numstat', 'HEAD', '--'])
    return this.gitParser.createLineStatsResult(output)
  }

  /** 尚未产生任何提交时，HEAD 不存在；先探测再决定是否走初始仓库 diff。 */
  private async hasHeadCommit(): Promise<boolean> {
    try {
      await this.gitCommandRunner.runGit(['rev-parse', '--verify', 'HEAD'])
      return true
    } catch (error) {
      const appError = AppError.from(error)
      if (appError.code === 'VALIDATION') throw error

      this.log.debug('当前 Git 仓库还没有可验证的 HEAD，按初始仓库统计', {
        error: appError.message,
      })
      return false
    }
  }

  /** 无 HEAD 的初始仓库：合并暂存区与工作区 diff，避免对无效 revision 反复报错。 */
  private async getInitialRepositoryTrackedLineStats(): Promise<WorkspaceGitLineStats> {
    const [cachedOutput, workingOutput] = await Promise.all([
      this.gitCommandRunner.runGit(['diff', '--cached', '--numstat', '--']),
      this.gitCommandRunner.runGit(['diff', '--numstat', '--']),
    ])
    return this.gitParser.createLineStatsResult(`${cachedOutput}\n${workingOutput}`)
  }

  /** 统计未跟踪文件；git ls-files -z 用 NUL 分隔，能安全处理带空格路径。 */
  private async getUntrackedLineStats(): Promise<WorkspaceGitLineStats> {
    const output = await this.gitCommandRunner.runGit([
      'ls-files',
      '--others',
      '--exclude-standard',
      '-z',
    ])
    const paths = output.split('\0').filter(Boolean).slice(0, MAX_UNTRACKED_LINE_STAT_FILES)
    const initialStats: WorkspaceGitLineStats = {
      additions: 0,
      deletions: 0,
      changedFiles: 0,
      binaryFiles: 0,
    }

    const partialStats = await Promise.all(
      paths.map((path) => this.getUntrackedFileLineStats(path))
    )
    return partialStats.reduce((stats, entry) => this.mergeLineStats(stats, entry), initialStats)
  }

  /** 计算单个未跟踪文件的新增行数，二进制或过大文件只记为 binaryFiles。 */
  private async getUntrackedFileLineStats(path: string): Promise<WorkspaceGitLineStats> {
    const emptyStats: WorkspaceGitLineStats = {
      additions: 0,
      deletions: 0,
      changedFiles: 0,
      binaryFiles: 0,
    }

    try {
      const resolvedPath = this.workspacePaths.resolveWithinRoot(path)
      const fileStat = await stat(resolvedPath)
      if (!fileStat.isFile()) return emptyStats

      if (fileStat.size > MAX_UNTRACKED_LINE_STAT_BYTES) return {
          ...emptyStats,
          changedFiles: 1,
          binaryFiles: 1,
        }

      const content = await readFile(resolvedPath)
      if (content.includes(0)) return {
          ...emptyStats,
          changedFiles: 1,
          binaryFiles: 1,
        }

      return {
        ...emptyStats,
        additions: this.countTextLines(content.toString('utf8')),
        changedFiles: 1,
      }
    } catch (error) {
      this.log.debug('统计未跟踪文件行数失败', { path, error })
      return emptyStats
    }
  }

  /** 统计文本行数；末尾换行不额外算空行。 */
  private countTextLines(content: string): number {
    if (isEmpty(content)) return 0

    const lines = content.split(/\r\n|\r|\n/)
    return isEmpty(lines[lines.length - 1]) ? lines.length - 1 : lines.length
  }

  /** 合并两份行数统计。 */
  private mergeLineStats(
    left: WorkspaceGitLineStats,
    right: WorkspaceGitLineStats
  ): WorkspaceGitLineStats {
    return {
      additions: left.additions + right.additions,
      deletions: left.deletions + right.deletions,
      changedFiles: left.changedFiles + right.changedFiles,
      binaryFiles: left.binaryFiles + right.binaryFiles,
    }
  }
}

export { GitLineStats, GitLineStats as WorkspaceGitLineStatsService }
