import type {
  WorkspaceGitBranch,
  WorkspaceGitDiffResult,
  WorkspaceGitFileStatusEntry,
  WorkspaceGitLineStats,
  WorkspaceGitLogEntry,
  WorkspaceGitStatusResult,
} from '@shared/types'

const DEFAULT_GIT_DIFF_MAX_CHARS = 20_000

class WorkspaceGitHelper {
  createStatusResult(rawStatus: string): WorkspaceGitStatusResult {
    const lines = rawStatus
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter(Boolean)

    if (!lines.length) {
      return {
        branch: null,
        upstream: null,
        ahead: 0,
        behind: 0,
        isClean: true,
        changedFiles: 0,
        stagedFiles: 0,
        unstagedFiles: 0,
        untrackedFiles: 0,
        entries: [],
      }
    }

    const { branch, upstream, ahead, behind } = this.parseBranchHeader(lines[0])
    const entries = lines.slice(1).map((line) => this.parseStatusEntry(line))

    return {
      branch,
      upstream,
      ahead,
      behind,
      isClean: !entries.length,
      changedFiles: entries.length,
      stagedFiles: entries.filter((entry) => entry.indexStatus !== ' ' && entry.indexStatus !== '?')
        .length,
      unstagedFiles: entries.filter(
        (entry) => entry.workTreeStatus !== ' ' && entry.workTreeStatus !== '?'
      ).length,
      untrackedFiles: entries.filter(
        (entry) => entry.indexStatus === '?' && entry.workTreeStatus === '?'
      ).length,
      entries,
    }
  }

  createDiffResult(
    rawDiff: string,
    staged: boolean,
    path?: string,
    maxChars?: number,
    scope?: WorkspaceGitDiffResult['scope']
  ): WorkspaceGitDiffResult {
    const normalizedMaxChars = this.normalizeMaxChars(maxChars)
    const truncated = rawDiff.length > normalizedMaxChars

    return {
      scope: scope ?? (staged ? 'staged' : 'working'),
      path,
      diff: truncated ? rawDiff.slice(0, normalizedMaxChars) : rawDiff,
      truncated,
    }
  }

  createLineStatsResult(rawNumstat: string): WorkspaceGitLineStats {
    const initial: WorkspaceGitLineStats = {
      additions: 0,
      deletions: 0,
      changedFiles: 0,
      binaryFiles: 0,
    }

    return rawNumstat
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .reduce((stats, line) => {
        const [additions, deletions] = line.split(/\s+/, 3)
        const isBinary = additions === '-' || deletions === '-'

        return {
          additions: stats.additions + (isBinary ? 0 : Number(additions) || 0),
          deletions: stats.deletions + (isBinary ? 0 : Number(deletions) || 0),
          changedFiles: stats.changedFiles + 1,
          binaryFiles: stats.binaryFiles + (isBinary ? 1 : 0),
        }
      }, initial)
  }

  createBranchListResult(rawBranches: string): WorkspaceGitBranch[] {
    return rawBranches
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter(Boolean)
      .map((line) => {
        const [name = '', head = '', upstream = ''] = line.split('\t')

        return {
          name,
          current: head === '*',
          upstream: upstream || null,
        }
      })
      .filter((branch) => !!branch.name)
  }

  createLogResult(rawLog: string): WorkspaceGitLogEntry[] {
    return rawLog
      .split('\x1e')
      .map((record) => record.trim())
      .filter(Boolean)
      .map((record) => {
        const [
          sha = '',
          shortSha = '',
          subject = '',
          authorName = '',
          authorEmail = '',
          timestamp = '',
          refs = '',
        ] = record.split('\x1f')

        return {
          sha,
          shortSha,
          subject,
          authorName,
          authorEmail: authorEmail || null,
          authoredAt: Number(timestamp) * 1000 || 0,
          refs: refs
            .split(',')
            .map((ref) => ref.trim())
            .filter(Boolean),
        }
      })
      .filter((entry) => !!entry.sha)
  }

  createCommitMessage(status: WorkspaceGitStatusResult): string {
    const entries = status.entries
    if (!entries.length) {
      return 'Update workspace changes'
    }

    if (entries.length === 1) {
      const [entry] = entries
      return this.truncateCommitSubject(
        `${this.getCommitVerb(entry.indexStatus)} ${this.createCommitPathLabel(entry.path)}`
      )
    }

    const scope = this.createCommitScopeLabel(entries)
    const verb = this.getAggregateCommitVerb(entries)

    return this.truncateCommitSubject(`${verb} ${scope}`)
  }

  private parseBranchHeader(headerLine: string): {
    branch: string | null
    upstream: string | null
    ahead: number
    behind: number
  } {
    const header = headerLine.startsWith('## ') ? headerLine.slice(3) : headerLine
    const metaMatch = header.match(/\[(.+)\]$/)
    const meta = metaMatch?.[1] ?? ''
    const withoutMeta = metaMatch ? header.slice(0, metaMatch.index).trim() : header.trim()
    const [branchPart, upstreamPart] = withoutMeta.split('...')

    return {
      branch: branchPart?.trim() || null,
      upstream: upstreamPart?.trim() || null,
      ahead: this.extractCounter(meta, 'ahead'),
      behind: this.extractCounter(meta, 'behind'),
    }
  }

  private parseStatusEntry(line: string): WorkspaceGitFileStatusEntry {
    const status = line.slice(0, 2)
    const path = line.slice(3).trim()

    return {
      indexStatus: status[0] ?? ' ',
      workTreeStatus: status[1] ?? ' ',
      path,
    }
  }

  private getCommitVerb(status: string): string {
    switch (status) {
      case 'A':
      case '?':
        return 'Add'
      case 'D':
        return 'Remove'
      case 'R':
        return 'Rename'
      default:
        return 'Update'
    }
  }

  private getAggregateCommitVerb(entries: WorkspaceGitFileStatusEntry[]): string {
    const statuses = entries.map((entry) => entry.indexStatus)
    if (statuses.every((status) => status === 'A' || status === '?')) {
      return 'Add'
    }

    if (statuses.every((status) => status === 'D')) {
      return 'Remove'
    }

    if (statuses.every((status) => status === 'R')) {
      return 'Rename'
    }

    return 'Update'
  }

  private createCommitScopeLabel(entries: WorkspaceGitFileStatusEntry[]): string {
    const paths = entries.map((entry) => this.getCommitTargetPath(entry.path)).filter(Boolean)
    const [firstPath] = paths
    const firstSegment = firstPath?.split('/')[0] ?? null
    const sharedTopLevel =
      firstSegment && paths.every((path) => path.split('/')[0] === firstSegment)
        ? firstSegment
        : null

    return sharedTopLevel ? `${sharedTopLevel} changes` : `${entries.length} files`
  }

  private createCommitPathLabel(path: string): string {
    const targetPath = this.getCommitTargetPath(path)
    if (targetPath.length <= 48) {
      return targetPath
    }

    const segments = targetPath.split('/')
    const fileName = segments[segments.length - 1] ?? targetPath
    return fileName.length <= 48 ? fileName : `${fileName.slice(0, 45)}...`
  }

  private getCommitTargetPath(path: string): string {
    const normalized = path.replace(/^"|"$/g, '')
    const renameSeparator = ' -> '
    const renameIndex = normalized.lastIndexOf(renameSeparator)
    const target =
      renameIndex >= 0 ? normalized.slice(renameIndex + renameSeparator.length) : normalized

    return target.trim() || 'workspace'
  }

  private truncateCommitSubject(subject: string): string {
    return subject.length <= 72 ? subject : `${subject.slice(0, 69)}...`
  }

  private extractCounter(meta: string, kind: 'ahead' | 'behind'): number {
    const match = meta.match(new RegExp(`${kind}\\s+(\\d+)`))
    return match ? +match[1] : 0
  }

  private normalizeMaxChars(maxChars?: number): number {
    if (!maxChars) return DEFAULT_GIT_DIFF_MAX_CHARS
    return Math.min(Math.max(maxChars, 500), 200_000)
  }
}

export { WorkspaceGitHelper }
