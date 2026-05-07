import { spawn } from 'child_process'
import { readdir, realpath, stat } from 'fs/promises'
import { resolve } from 'path'
import { AppError } from '@shared/error'
import type {
  WorkbenchDirectoryEntry,
  WorkbenchListDirectoryRequest,
  WorkbenchListDirectoryResult,
} from '@shared/types'
import { toPortableRelativePath } from '@shared/utils/PathContainmentHelper'
import type { WorkbenchDirectoryEntryHelper } from './WorkbenchDirectoryEntryHelper'
import type { WorkbenchPathResolver } from './WorkbenchPathResolver'

const DEFAULT_DIRECTORY_LIMIT = 1000
const MAX_DIRECTORY_LIMIT = 5000

class WorkbenchDirectoryListingService {
  constructor(
    private readonly pathResolver: WorkbenchPathResolver,
    private readonly entryHelper: WorkbenchDirectoryEntryHelper
  ) {}

  async listDirectory(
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
      limitedDirents.map(async (entry): Promise<WorkbenchDirectoryEntry | null> => {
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
    if (!normalizedPaths.length) {
      return new Set()
    }

    return new Promise((resolve) => {
      const child = spawn('git', ['-C', projectRoot, 'check-ignore', '-z', '--stdin'], {
        stdio: ['pipe', 'pipe', 'ignore'],
      })
      const outputChunks: Buffer[] = []

      child.stdout.on('data', (chunk: Buffer) => outputChunks.push(chunk))
      child.on('error', () => resolve(new Set()))
      child.on('close', (code) => {
        if (code !== 0) {
          resolve(new Set())
          return
        }

        const ignoredPaths = Buffer.concat(outputChunks)
          .toString('utf8')
          .split('\0')
          .filter(Boolean)
          .map((path) => toPortableRelativePath(path))
        resolve(new Set(ignoredPaths))
      })

      child.stdin.end(`${normalizedPaths.join('\0')}\0`)
    })
  }

  private normalizeLimit(value: number | undefined): number {
    if (!value || !Number.isFinite(value)) {
      return DEFAULT_DIRECTORY_LIMIT
    }

    return Math.min(MAX_DIRECTORY_LIMIT, Math.max(1, Math.round(value)))
  }
}

export { WorkbenchDirectoryListingService }
