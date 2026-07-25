import { opendir, realpath, stat } from 'node:fs/promises'
import { basename } from 'node:path'

import { shouldSkipWorkspaceToolDirectory } from '@velaros-ai/core/constants/workspaceVisibility'

import type { WorkspaceProjectDirectoryEntry } from '@velaros/ipc'

import type { PathResolver } from './PathResolver'

class DirectoryEntries {
  constructor(private readonly pathResolver: PathResolver) {}

  public async toDirectoryEntry(
    projectRoot: string,
    requestedPath: string,
    includeHidden: boolean
  ): Promise<WorkspaceProjectDirectoryEntry> {
    const realPath = await realpath(requestedPath)
    this.pathResolver.assertAllowedProjectPath(projectRoot, requestedPath, requestedPath)
    this.pathResolver.assertAllowedProjectPath(projectRoot, realPath, requestedPath)

    const entryStats = await stat(realPath)
    const isDirectory = entryStats.isDirectory()

    return {
      name: basename(requestedPath),
      path: this.pathResolver.toProjectRelativePath(projectRoot, requestedPath),
      type: isDirectory ? 'directory' : 'file',
      size: entryStats.isFile() ? entryStats.size : null,
      modifiedAt: entryStats.mtimeMs,
      hasChildren: isDirectory ? await this.hasVisibleChildren(realPath, includeHidden) : false,
    }
  }

  public shouldIncludeEntry(name: string, isDirectory: boolean, includeHidden: boolean): boolean {
    if (isDirectory && shouldSkipWorkspaceToolDirectory(name)) return false

    if (!includeHidden && name.startsWith('.')) return false

    return true
  }

  public shouldIncludeDirectoryListingEntry(
    name: string,
    isDirectory: boolean,
    includeHidden: boolean
  ): boolean {
    if (isDirectory && name === '.git') return false

    if (!includeHidden && name.startsWith('.')) return false

    return true
  }

  public async hasVisibleDirectoryListingChildren(
    path: string,
    includeHidden: boolean
  ): Promise<boolean> {
    const directory = await opendir(path).catch(() => null)
    if (!directory) return false

    for await (const entry of directory) {
      if (this.shouldIncludeDirectoryListingEntry(entry.name, entry.isDirectory(), includeHidden))
        return true
    }
    return false
  }

  public async hasVisibleChildren(path: string, includeHidden: boolean): Promise<boolean> {
    const directory = await opendir(path).catch(() => null)
    if (!directory) return false

    for await (const entry of directory) {
      if (this.shouldIncludeEntry(entry.name, entry.isDirectory(), includeHidden)) return true
    }
    return false
  }
}

export { DirectoryEntries, DirectoryEntries as WorkbenchDirectoryEntryHelper }
