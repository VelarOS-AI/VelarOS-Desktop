import { readdir, realpath, stat } from 'node:fs/promises'
import { resolve } from 'node:path'

import { execa } from 'execa'

import { AppError } from '@shared/error'
import type {
  WorkbenchDirectoryEntry,
  WorkbenchListDirectoryRequest,
  WorkbenchListDirectoryResult,
} from '@shared/types'
import { toPortableRelativePath } from '@shared/utils/PathContainmentHelper'

import type { DirectoryEntries } from './FileEntries'
import type { PathResolver } from './PathResolver'

const DEFAULT_DIRECTORY_LIMIT = 1000
const MAX_DIRECTORY_LIMIT = 5000

class DirectoryListing {
  private readonly log = Log.tag('WorkbenchDirectoryListing')

  constructor(
    private readonly pathResolver: PathResolver,
    private readonly entryHelper: DirectoryEntries
  ) {}

  public async listDirectory(
    request: WorkbenchListDirectoryRequest
  ): Promise<WorkbenchListDirectoryResult> {
    const projectRoot = await this.pathResolver.resolveProjectRoot(request.projectRoot)
    const directoryPath = await this.pathResolver.resolveInsideProject(
      projectRoot,
      request.path ?? '.'
    )
    const directoryStats = await stat(directoryPath.realPath)

    if (!directoryStats.isDirectory()) {
      throw new AppError('VALIDATION', '工作台目录读取目标必须是目录。')
    }

    const limit = this.normalizeLimit(request.limit)
    const includeHidden = request.includeHidden === true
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
    const directoryGitIgnoredPaths = await this.getGitIgnoredPaths(
      projectRoot,
      directoryRelativePath === '.' ? [] : [directoryRelativePath]
    )
    const isDirectoryGitIgnored = directoryGitIgnoredPaths.has(directoryRelativePath)
    const gitIgnoredPaths = await this.getGitIgnoredPaths(
      projectRoot,
      limitedDirents.map((entry) =>
        this.pathResolver.toProjectRelativePath(
          projectRoot,
          resolve(directoryPath.requestedPath, entry.name)
        )
      )
    )
    const entryResults = await Promise.all(
      limitedDirents.map(async (entry): Promise<Nullable<WorkbenchDirectoryEntry>> => {
        const requestedEntryPath = resolve(directoryPath.requestedPath, entry.name)
        const realEntryPath = await realpath(requestedEntryPath).catch(() => null)
        if (!realEntryPath) {
          return null
        }

        if (
          !this.pathResolver.isAllowedProjectPath(projectRoot, requestedEntryPath) ||
          !this.pathResolver.isAllowedProjectPath(projectRoot, realEntryPath)
        ) {
          return null
        }

        const entryStats = await stat(realEntryPath).catch(() => null)
        if (!entryStats) {
          return null
        }

        const isDirectory = entryStats?.isDirectory() ?? entry.isDirectory()

        return {
          name: entry.name,
          path: this.pathResolver.toProjectRelativePath(projectRoot, requestedEntryPath),
          type: isDirectory ? 'directory' : 'file',
          size: entryStats?.isFile() ? entryStats.size : null,
          modifiedAt: entryStats ? entryStats.mtimeMs : null,
          gitIgnored:
            isDirectoryGitIgnored ||
            gitIgnoredPaths.has(
              this.pathResolver.toProjectRelativePath(projectRoot, requestedEntryPath)
            ),
          hasChildren: isDirectory
            ? await this.entryHelper.hasVisibleDirectoryListingChildren(
                realEntryPath,
                includeHidden
              )
            : false,
        }
      })
    )
    const entries = entryResults.filter((entry): entry is WorkbenchDirectoryEntry => !!entry)

    entries.sort((a, b) => {
      if (a.type !== b.type) {
        return a.type === 'directory' ? -1 : 1
      }

      return a.name.localeCompare(b.name)
    })

    return {
      projectRoot,
      path: this.pathResolver.toProjectRelativePath(projectRoot, directoryPath.requestedPath),
      entries,
      truncated: visibleDirents.length > limit,
    }
  }

  private async getGitIgnoredPaths(projectRoot: string, paths: string[]): Promise<Set<string>> {
    const normalizedPaths = paths.filter((path) => path && path !== '.')
    if (normalizedPaths.isEmpty) {
      return new Set()
    }

    // `git check-ignore --stdin -z`：通过 stdin 注入 NUL 分隔的相对路径，stdout 回吐被忽略的路径子集。
    // execa 的 `input` 选项直接处理 stdin 写入与关闭；非零退出（含 1=无任何路径被忽略）按"空集合"对待。
    // `stderr: 'ignore'` 与历史 `stdio: ['pipe', 'pipe', 'ignore']` 行为一致。
    try {
      const result = await execa(
        'git',
        ['-C', projectRoot, 'check-ignore', '-z', '--stdin'],
        {
          input: `${normalizedPaths.join('\0')}\0`,
          stderr: 'ignore',
          reject: false,
        }
      )
      if (result.exitCode !== 0) {
        return new Set()
      }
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
    if (!value || !Number.isFinite(value)) {
      return DEFAULT_DIRECTORY_LIMIT
    }

    return Math.min(MAX_DIRECTORY_LIMIT, Math.max(1, Math.round(value)))
  }
}


export { DirectoryListing, DirectoryListing as WorkbenchDirectoryListingService }
