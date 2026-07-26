import type { Dirent } from 'node:fs'
import { lstat, readdir, realpath, stat } from 'node:fs/promises'
import { resolve } from 'node:path'

import { isEmpty, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { toPortableWorkspaceRelativePath as toPortableRelativePath } from '@velaros-ai/workspace'
import { execa } from 'execa'

import type {
  WorkspaceProjectDirectoryEntry,
  WorkspaceProjectListDirectoryRequest,
  WorkspaceProjectListDirectoryResult,
} from '@velaros/ipc'

import type { DirectoryEntries } from './FileEntries'
import type { PathResolver } from './PathResolver'

const DEFAULT_DIRECTORY_LIMIT = 1000
const MAX_DIRECTORY_LIMIT = 5000
const DIRECTORY_ENTRY_IO_CONCURRENCY = 32
const DIRECTORY_CHILD_PROBE_ENTRY_LIMIT = 128

async function mapWithConcurrency<TInput, TOutput>(
  values: readonly TInput[],
  concurrency: number,
  mapper: (value: TInput) => Promise<TOutput>
): Promise<TOutput[]> {
  const results: TOutput[] = []
  let nextIndex = 0

  async function runWorker(): Promise<void> {
    while (nextIndex < values.length) {
      const index = nextIndex
      nextIndex += 1
      results[index] = await mapper(values[index] as TInput)
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), values.length)
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()))
  return results
}

class DirectoryListing {
  private readonly log = Log.tag('ProjectDirectoryListing')

  constructor(
    private readonly pathResolver: PathResolver,
    private readonly entryHelper: DirectoryEntries
  ) {}

  public async listDirectory(
    request: WorkspaceProjectListDirectoryRequest
  ): Promise<WorkspaceProjectListDirectoryResult> {
    const projectRoot = await this.pathResolver.resolveProjectRoot(request.projectRoot)
    const directoryPath = await this.pathResolver.resolveInsideProject(
      projectRoot,
      request.path ?? '.'
    )
    const directoryStats = await stat(directoryPath.realPath)

    if (!directoryStats.isDirectory()) {
      throw new AppError('VALIDATION', '项目目录读取目标必须是目录。')
    }

    const limit = this.normalizeLimit(request.limit)
    const includeHidden = !!request.includeHidden
    const dirents = await readdir(directoryPath.realPath, { withFileTypes: true })
    const visibleDirents = dirents.filter((entry) =>
      this.entryHelper.shouldIncludeDirectoryListingEntry(
        entry.name,
        entry.isDirectory(),
        includeHidden
      )
    )
    const limitedDirents = visibleDirents.slice(0, limit)
    const directoryRelativePath = this.pathResolver.toProjectRelativePath(
      projectRoot,
      directoryPath.requestedPath
    )
    const entryRelativePaths = limitedDirents.map((entry) =>
      this.pathResolver.toProjectRelativePath(
        projectRoot,
        resolve(directoryPath.requestedPath, entry.name)
      )
    )
    const gitIgnoredPaths = await this.getGitIgnoredPaths(projectRoot, [
      ...(directoryRelativePath === '.' ? [] : [directoryRelativePath]),
      ...entryRelativePaths,
    ])
    const isDirectoryGitIgnored = gitIgnoredPaths.has(directoryRelativePath)
    const entryResults = await mapWithConcurrency(
      limitedDirents,
      DIRECTORY_ENTRY_IO_CONCURRENCY,
      (entry) =>
        this.toDirectoryEntry({
          projectRoot,
          requestedDirectoryPath: directoryPath.requestedPath,
          entry,
          includeHidden,
          inspectDirectoryChildren: limitedDirents.length <= DIRECTORY_CHILD_PROBE_ENTRY_LIMIT,
          isDirectoryGitIgnored,
          gitIgnoredPaths,
        })
    )
    const entries = entryResults.filter((entry): entry is WorkspaceProjectDirectoryEntry => !!entry)

    entries.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'directory' ? -1 : 1

      return a.name.localeCompare(b.name)
    })

    return {
      projectRoot,
      path: this.pathResolver.toProjectRelativePath(projectRoot, directoryPath.requestedPath),
      entries,
      truncated: visibleDirents.length > limit,
    }
  }

  private async toDirectoryEntry(options: {
    projectRoot: string
    requestedDirectoryPath: string
    entry: Dirent
    includeHidden: boolean
    inspectDirectoryChildren: boolean
    isDirectoryGitIgnored: boolean
    gitIgnoredPaths: ReadonlySet<string>
  }): Promise<Nullable<WorkspaceProjectDirectoryEntry>> {
    const requestedEntryPath = resolve(options.requestedDirectoryPath, options.entry.name)
    if (!this.pathResolver.isAllowedProjectPath(options.projectRoot, requestedEntryPath))
      return null

    let realEntryPath = requestedEntryPath
    let isDirectory = options.entry.isDirectory()
    let isFile = options.entry.isFile()
    let size: Nullable<number> = null
    let modifiedAt: Nullable<number> = null
    if (options.entry.isSymbolicLink()) {
      const resolvedEntryPath = await realpath(requestedEntryPath).catch(() => null)
      if (
        !resolvedEntryPath ||
        !this.pathResolver.isAllowedProjectPath(options.projectRoot, resolvedEntryPath)
      )
        return null

      const resolvedStats = await stat(resolvedEntryPath).catch(() => null)
      if (!resolvedStats) return null
      realEntryPath = resolvedEntryPath
      isDirectory = resolvedStats.isDirectory()
      isFile = resolvedStats.isFile()
      size = isFile ? resolvedStats.size : null
      modifiedAt = resolvedStats.mtimeMs
    } else if (!isDirectory && !isFile) {
      const entryStats = await lstat(requestedEntryPath).catch(() => null)
      if (!entryStats) return null
      isDirectory = entryStats.isDirectory()
      isFile = entryStats.isFile()
      size = isFile ? entryStats.size : null
      modifiedAt = entryStats.mtimeMs
    }

    if (!isDirectory && !isFile) return null

    const path = this.pathResolver.toProjectRelativePath(options.projectRoot, requestedEntryPath)
    return {
      name: options.entry.name,
      path,
      type: isDirectory ? 'directory' : 'file',
      // 文件内容真正打开时会返回精确 metadata；树的热路径不为普通子项逐个 stat。
      size,
      modifiedAt,
      gitIgnored: options.isDirectoryGitIgnored || options.gitIgnoredPaths.has(path),
      hasChildren: isDirectory
        ? !options.inspectDirectoryChildren ||
          (await this.entryHelper.hasVisibleDirectoryListingChildren(
            realEntryPath,
            options.includeHidden
          ))
        : false,
    }
  }

  private async getGitIgnoredPaths(projectRoot: string, paths: string[]): Promise<Set<string>> {
    const normalizedPaths = paths.filter((path) => path && path !== '.')
    if (isEmpty(normalizedPaths)) return new Set()

    // `git check-ignore --stdin -z`：通过 stdin 注入 NUL 分隔的相对路径，stdout 回吐被忽略的路径子集。
    // execa 的 `input` 选项直接处理 stdin 写入与关闭；非零退出（含 1=无任何路径被忽略）按"空集合"对待。
    // `stderr: 'ignore'` 与历史 `stdio: ['pipe', 'pipe', 'ignore']` 行为一致。
    try {
      const result = await execa('git', ['-C', projectRoot, 'check-ignore', '-z', '--stdin'], {
        input: `${normalizedPaths.join('\0')}\0`,
        stderr: 'ignore',
        reject: false,
      })
      if (result.exitCode !== 0) return new Set()
      const ignoredPaths = result.stdout
        .split('\0')
        .filter(Boolean)
        .map((path) => toPortableRelativePath(path))
      return new Set(ignoredPaths)
    } catch (error) {
      this.log.debug('读取目录列表的 Git 忽略路径失败', {
        projectRoot,
        error,
      })
      return new Set()
    }
  }

  private normalizeLimit(value: number | undefined): number {
    if (!value || !Number.isFinite(value)) return DEFAULT_DIRECTORY_LIMIT

    return Math.min(MAX_DIRECTORY_LIMIT, Math.max(1, Math.round(value)))
  }
}

export { DirectoryListing }
