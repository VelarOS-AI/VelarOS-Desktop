import type {
  WorkspaceGitDiffResult,
  WorkspaceGitFileStatusEntry,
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
      stagedFiles: entries.filter((entry) => entry.indexStatus !== ' ' && entry.indexStatus !== '?').length,
      unstagedFiles: entries.filter((entry) => entry.workTreeStatus !== ' ' && entry.workTreeStatus !== '?').length,
      untrackedFiles: entries.filter((entry) => entry.indexStatus === '?' && entry.workTreeStatus === '?').length,
      entries,
    }
  }

  createDiffResult(
    rawDiff: string,
    staged: boolean,
    path?: string,
    maxChars?: number,
  ): WorkspaceGitDiffResult {
    const normalizedMaxChars = this.normalizeMaxChars(maxChars)
    const truncated = rawDiff.length > normalizedMaxChars

    return {
      scope: staged ? 'staged' : 'working',
      path,
      diff: truncated ? rawDiff.slice(0, normalizedMaxChars) : rawDiff,
      truncated,
    }
  }

  private parseBranchHeader(headerLine: string): {
    branch: string | null
    upstream: string | null
    ahead: number
    behind: number
  } {
    const header = headerLine.startsWith('## ')
      ? headerLine.slice(3)
      : headerLine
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
