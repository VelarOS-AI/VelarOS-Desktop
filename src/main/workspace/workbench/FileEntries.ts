import { readdir, realpath, stat } from 'node:fs/promises'
import { basename } from 'node:path'

import {
  shouldSkipWorkspaceToolDirectory,
  WorkspaceInternalDirectoryNameSet,
  WorkspaceInternalEntryNameSet,
} from '@shared/constants/workspaceVisibility'
import type { WorkbenchDirectoryEntry } from '@shared/types'

import type { PathResolver } from './PathResolver'

class DirectoryEntries {
  constructor(private readonly pathResolver: PathResolver) {}

  public async toDirectoryEntry(
    projectRoot: string,
    requestedPath: string,
    includeHidden: boolean
  ): Promise<WorkbenchDirectoryEntry> {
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
    if (WorkspaceInternalEntryNameSet.has(name)) {
      return false
    }

    if (isDirectory && shouldSkipWorkspaceToolDirectory(name)) {
      return false
    }

    if (!includeHidden && name.startsWith('.')) {
      return false
    }

    return true
  }

  public shouldIncludeDirectoryListingEntry(
    name: string,
    isDirectory: boolean,
    includeHidden: boolean
  ): boolean {
    if (WorkspaceInternalEntryNameSet.has(name) || WorkspaceInternalDirectoryNameSet.has(name)) {
      return false
    }

    if (isDirectory && name === '.git') {
      return false
    }

    if (!includeHidden && name.startsWith('.')) {
      return false
    }

    return true
  }

  public async hasVisibleDirectoryListingChildren(
    path: string,
    includeHidden: boolean
  ): Promise<boolean> {
    const entries = await readdir(path, { withFileTypes: true }).catch(() => [])
    return entries.some((entry) =>
      this.shouldIncludeDirectoryListingEntry(entry.name, entry.isDirectory(), includeHidden)
    )
  }

  public async hasVisibleChildren(path: string, includeHidden: boolean): Promise<boolean> {
    const entries = await readdir(path, { withFileTypes: true }).catch(() => [])
    return entries.some((entry) =>
      this.shouldIncludeEntry(entry.name, entry.isDirectory(), includeHidden)
    )
  }
}


export { DirectoryEntries, DirectoryEntries as WorkbenchDirectoryEntryHelper }
