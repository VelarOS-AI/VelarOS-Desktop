import { readFile, stat } from 'fs/promises'
import type { WorkspaceGitLineStats } from '@shared/types'
import { WorkspaceGitCommandRunner } from './WorkspaceGitCommandRunner'
import type { WorkspaceGitHelper } from './utils/WorkspaceGitHelper'
import type { WorkspacePathHelper } from './utils/WorkspacePathHelper'

const MAX_UNTRACKED_LINE_STAT_BYTES = 1024 * 1024
const MAX_UNTRACKED_LINE_STAT_FILES = 100

class WorkspaceGitLineStatsService {
  constructor(
    private readonly gitCommandRunner: WorkspaceGitCommandRunner,
    private readonly workspaceGitHelper: WorkspaceGitHelper,
    private readonly workspacePathHelper: WorkspacePathHelper
  ) {}

  async getLineStats(): Promise<WorkspaceGitLineStats> {
    const trackedStats = await this.getTrackedLineStats()
    const untrackedStats = await this.getUntrackedLineStats()

    return this.mergeLineStats(trackedStats, untrackedStats)
  }

  async getStagedLineStats(): Promise<WorkspaceGitLineStats> {
    const output = await this.gitCommandRunner.runGit(['diff', '--cached', '--numstat', '--'])
    return this.workspaceGitHelper.createLineStatsResult(output)
  }

  private async getTrackedLineStats(): Promise<WorkspaceGitLineStats> {
    try {
      const output = await this.gitCommandRunner.runGit(['diff', '--numstat', 'HEAD', '--'])
      return this.workspaceGitHelper.createLineStatsResult(output)
    } catch {
      const [cachedOutput, workingOutput] = await Promise.all([
        this.gitCommandRunner.runGit(['diff', '--cached', '--numstat', '--']),
        this.gitCommandRunner.runGit(['diff', '--numstat', '--']),
      ])
      return this.workspaceGitHelper.createLineStatsResult(`${cachedOutput}\n${workingOutput}`)
    }
  }

  private async getUntrackedLineStats(): Promise<WorkspaceGitLineStats> {
    const output = await this.gitCommandRunner.runGit(['ls-files', '--others', '--exclude-standard', '-z'])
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

  private async getUntrackedFileLineStats(path: string): Promise<WorkspaceGitLineStats> {
    const emptyStats: WorkspaceGitLineStats = {
      additions: 0,
      deletions: 0,
      changedFiles: 0,
      binaryFiles: 0,
    }

    try {
      const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
      const fileStat = await stat(resolvedPath)
      if (!fileStat.isFile()) {
        return emptyStats
      }

      if (fileStat.size > MAX_UNTRACKED_LINE_STAT_BYTES) {
        return {
          ...emptyStats,
          changedFiles: 1,
          binaryFiles: 1,
        }
      }

      const content = await readFile(resolvedPath)
      if (content.includes(0)) {
        return {
          ...emptyStats,
          changedFiles: 1,
          binaryFiles: 1,
        }
      }

      return {
        ...emptyStats,
        additions: this.countTextLines(content.toString('utf8')),
        changedFiles: 1,
      }
    } catch {
      return emptyStats
    }
  }

  private countTextLines(content: string): number {
    if (!content.length) {
      return 0
    }

    const lines = content.split(/\r\n|\r|\n/)
    return lines[lines.length - 1] === '' ? lines.length - 1 : lines.length
  }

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

export { WorkspaceGitLineStatsService }
