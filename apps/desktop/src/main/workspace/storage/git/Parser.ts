import { isEmpty, toNullable } from '@velaros/core'
import type {
  WorkspaceGitBranch,
  WorkspaceGitDiffResult,
  WorkspaceGitFileStatusEntry,
  WorkspaceGitLineStats,
  WorkspaceGitLogEntry,
  WorkspaceGitStatusResult,
} from '@velaros/core/types'

// diff 默认只返回前 20k 字符，防止大型变更把响应撑得过长。
const DEFAULT_GIT_DIFF_MAX_CHARS = 20_000

/**
 * Git 输出解析辅助器。
 *
 * GitStore 负责运行 git 命令；这里负责把原始 stdout 转成稳定的领域结构，
 * 同时生成简单的默认提交信息。
 */
class GitParser {
  /** 解析 `git status --short --branch` 输出。 */
  public createStatusResult(rawStatus: string): WorkspaceGitStatusResult {
    const lines = rawStatus
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter(Boolean)

    if (isEmpty(lines)) return {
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

    const { branch, upstream, ahead, behind } = this.parseBranchHeader(lines[0])
    const entries = lines.slice(1).map((line) => this.parseStatusEntry(line))

    return {
      branch,
      upstream,
      ahead,
      behind,
      isClean: isEmpty(entries),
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

  /** 包装 diff 文本并按最大字符数截断。 */
  public createDiffResult(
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

  /** 解析 `git diff --numstat` 输出，二进制文件用 -/- 表示。 */
  public createLineStatsResult(rawNumstat: string): WorkspaceGitLineStats {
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

  /** 解析本地与远程引用：短名称、完整 ref、HEAD、upstream、提交时间、符号引用。 */
  public createBranchListResult(rawBranches: string): WorkspaceGitBranch[] {
    return rawBranches
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter(Boolean)
      .map((line) => {
        const [name = '', refname = '', head = '', upstream = '', timestamp = '', symref = ''] =
          line.split('\t')
        const kind: NonNullable<WorkspaceGitBranch['kind']> = refname.startsWith('refs/remotes/')
          ? 'remote'
          : 'local'

        return {
          name,
          current: head === '*',
          upstream: upstream || null,
          kind,
          lastCommitAt: Number(timestamp) * 1000 || 0,
          symbolic: !!symref,
        }
      })
      .filter((branch) => !!branch.name && !branch.symbolic)
      .map(({ symbolic: _symbolic, ...branch }) => branch)
  }

  /**
   * 解析提交历史。
   *
   * git log 使用单元分隔符和记录分隔符输出，能减少 subject/refs 中普通字符造成的解析歧义。
   */
  public createLogResult(rawLog: string): WorkspaceGitLogEntry[] {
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

  /** 根据当前变更生成一个简短默认提交信息。 */
  public createCommitMessage(status: WorkspaceGitStatusResult): string {
    const entries = status.entries
    if (isEmpty(entries)) return 'Update workspace changes'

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

  /** 解析 status 第一行中的分支、upstream、ahead/behind。 */
  private parseBranchHeader(headerLine: string): {
    branch: Nullable<string>
    upstream: Nullable<string>
    ahead: number
    behind: number
  } {
    const header = headerLine.startsWith('## ') ? headerLine.slice(3) : headerLine
    const metaMatch = header.match(/\[(.+)\]$/)
    const meta = metaMatch?.[1] ?? ''
    const withoutMeta = metaMatch ? header.slice(0, metaMatch.index).trim() : header.trim()
    const [branchPart, upstreamPart] = withoutMeta.split('...')

    return {
      branch: this.normalizeBranchHeaderBranchName(branchPart),
      upstream: upstreamPart?.trim() || null,
      ahead: this.extractCounter(meta, 'ahead'),
      behind: this.extractCounter(meta, 'behind'),
    }
  }

  /**
   * `git status --branch` on an unborn branch reports `No commits yet on <name>`
   * (or legacy `Initial commit on <name>`) instead of a plain branch ref.
   */
  private normalizeBranchHeaderBranchName(rawBranchPart: LooseOptional<string>): Nullable<string> {
    const branchPart = rawBranchPart?.trim()
    if (!branchPart) return null

    const noCommitsMatch = branchPart.match(/^No commits yet on (.+)$/i)
    if (noCommitsMatch?.[1]) return noCommitsMatch[1].trim()

    const initialCommitMatch = branchPart.match(/^Initial commit on (.+)$/i)
    if (initialCommitMatch?.[1]) return initialCommitMatch[1].trim()

    return branchPart
  }

  /** 解析 short status 的两列状态和路径。 */
  private parseStatusEntry(line: string): WorkspaceGitFileStatusEntry {
    const status = line.slice(0, 2)
    const rawPath = line.slice(3).trim()
    const isRenameLike =
      status[0] === 'R' || status[0] === 'C' || status[1] === 'R' || status[1] === 'C'
    const renamePath = isRenameLike ? this.parseRenamePath(rawPath) : null

    if (renamePath) return {
        indexStatus: status[0] ?? ' ',
        workTreeStatus: status[1] ?? ' ',
        path: renamePath.path,
        originalPath: renamePath.originalPath,
      }

    return {
      indexStatus: status[0] ?? ' ',
      workTreeStatus: status[1] ?? ' ',
      path: rawPath,
    }
  }

  /** short status 把 rename 写成 `old -> new`；内部路径使用可传给 git 的目标路径。 */
  private parseRenamePath(rawPath: string): Nullable<{ originalPath: string; path: string }> {
    const renameSeparator = ' -> '
    const renameIndex = rawPath.lastIndexOf(renameSeparator)
    if (renameIndex < 0) return null

    const originalPath = rawPath.slice(0, renameIndex).trim()
    const path = rawPath.slice(renameIndex + renameSeparator.length).trim()
    if (!originalPath || !path) return null

    return { originalPath, path }
  }

  /** 根据单文件状态选择提交动词。 */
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

  /** 多文件提交时，根据所有文件状态选择聚合动词。 */
  private getAggregateCommitVerb(entries: WorkspaceGitFileStatusEntry[]): string {
    const statuses = entries.map((entry) => entry.indexStatus)
    if (statuses.every((status) => status === 'A' || status === '?')) return 'Add'

    if (statuses.every((status) => status === 'D')) return 'Remove'

    if (statuses.every((status) => status === 'R')) return 'Rename'

    return 'Update'
  }

  /** 多文件提交标题里的范围描述：同一顶层目录则写目录，否则写文件数量。 */
  private createCommitScopeLabel(entries: WorkspaceGitFileStatusEntry[]): string {
    const paths = entries.map((entry) => this.getCommitTargetPath(entry.path)).filter(Boolean)
    const [firstPath] = paths
    const firstSegment = toNullable(firstPath?.split('/')[0])
    const sharedTopLevel =
      firstSegment && paths.every((path) => path.split('/')[0] === firstSegment)
        ? firstSegment
        : null

    return sharedTopLevel ? `${sharedTopLevel} changes` : `${entries.length} files`
  }

  /** 单文件提交标题里的路径描述，过长时尽量保留文件名。 */
  private createCommitPathLabel(path: string): string {
    const targetPath = this.getCommitTargetPath(path)
    if (targetPath.length <= 48) return targetPath

    const segments = targetPath.split('/')
    const fileName = segments[segments.length - 1] ?? targetPath
    return fileName.length <= 48 ? fileName : `${fileName.slice(0, 45)}...`
  }

  /** rename 状态里路径可能是 `old -> new`，提交标题应使用最终目标路径。 */
  private getCommitTargetPath(path: string): string {
    const normalized = path.replace(/^"|"$/g, '')
    const renameSeparator = ' -> '
    const renameIndex = normalized.lastIndexOf(renameSeparator)
    const target =
      renameIndex >= 0 ? normalized.slice(renameIndex + renameSeparator.length) : normalized

    return target.trim() || 'workspace'
  }

  /** Git 提交标题保持在常见 72 字符内。 */
  private truncateCommitSubject(subject: string): string {
    return subject.length <= 72 ? subject : `${subject.slice(0, 69)}...`
  }

  /** 从 branch meta 中提取 ahead/behind 数字。 */
  private extractCounter(meta: string, kind: 'ahead' | 'behind'): number {
    const match = meta.match(new RegExp(`${kind}\\s+(\\d+)`))
    return match ? Number(match[1]) : 0
  }

  /** diff 截断范围限制在 500 到 200k 字符之间。 */
  private normalizeMaxChars(maxChars?: number): number {
    if (!maxChars) return DEFAULT_GIT_DIFF_MAX_CHARS
    return Math.min(Math.max(maxChars, 500), 200_000)
  }
}

export { GitParser, GitParser as WorkspaceGitHelper }
