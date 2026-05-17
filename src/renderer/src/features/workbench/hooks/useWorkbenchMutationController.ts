import { useState } from 'react'

import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type {
  WorkbenchDeleteEntryResult, WorkbenchDirectoryEntry, WorkbenchMoveEntryResult, } from '@shared/types'
import { useLatest } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import { getParentPath, isSameOrChildPath,ROOT_PATH } from '@/features/workbench/models/shared/workbenchUtils'
import type { PendingTreeAction } from '@/features/workbench/types/workbenchTypes'
import { rendererIpc } from '@/ipc'

interface UseWorkbenchMutationControllerOptions {
  activeProject: Nullable<WorkbenchProject>
  selectedEntry: Nullable<WorkbenchDirectoryEntry>
  selectedEntryPath: Nullable<string>
  ensureNoUnsavedFilesInPath: (path: string) => boolean
  selectFile: (path: string) => Promise<void>
  moveOpenEntryPath: (previousPath: string, nextPath: string, modifiedAt?: LooseOptional<number>) => void
  closeOpenEntryPath: (path: string) => void
  setSelectedEntryPath: (path: Nullable<string>) => void
  refreshMutationParent: (parentPath: string) => Promise<void>
  pruneTreeCache: (path: string) => void
  resetSearch: () => void
  onTreeChanged: () => void
}

export function useWorkbenchMutationController({
  activeProject,
  selectedEntry,
  selectedEntryPath,
  ensureNoUnsavedFilesInPath,
  selectFile,
  moveOpenEntryPath,
  closeOpenEntryPath,
  setSelectedEntryPath,
  refreshMutationParent,
  pruneTreeCache,
  resetSearch,
  onTreeChanged,
}: UseWorkbenchMutationControllerOptions) {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const activeProjectRef = useLatest(activeProject)
  const closeOpenEntryPathLatest = useLatest(closeOpenEntryPath)
  const moveOpenEntryPathLatest = useLatest(moveOpenEntryPath)
  const onTreeChangedLatest = useLatest(onTreeChanged)
  const pruneTreeCacheLatest = useLatest(pruneTreeCache)
  const refreshMutationParentLatest = useLatest(refreshMutationParent)
  const resetSearchLatest = useLatest(resetSearch)
  const selectFileLatest = useLatest(selectFile)
  const setSelectedEntryPathLatest = useLatest(setSelectedEntryPath)

  const [pendingTreeAction, setPendingTreeAction] = useState<Nullable<PendingTreeAction>>(null)
  const [treeActionName, setTreeActionName] = useState('')
  const [isMutatingTree, setIsMutatingTree] = useState(false)

  function resetTreeAction(): void {
    setPendingTreeAction(null)
    setTreeActionName('')
  }

  function getTreeActionBasePath(): string {
    if (selectedEntry?.type === 'directory') {
      return selectedEntry.path
    }

    if (selectedEntryPath) {
      return getParentPath(selectedEntryPath)
    }

    return ROOT_PATH
  }

  function getTreeActionBasePathForEntry(entry: Nullable<WorkbenchDirectoryEntry>): string {
    if (entry?.type === 'directory') {
      return entry.path
    }

    if (entry) {
      return getParentPath(entry.path)
    }

    return getTreeActionBasePath()
  }

  function beginCreateEntry(
    type: WorkbenchDirectoryEntry['type'],
    baseEntry: Nullable<WorkbenchDirectoryEntry> = null
  ): void {
    setPendingTreeAction({
      kind: type === 'file' ? 'create-file' : 'create-directory',
      basePath: getTreeActionBasePathForEntry(baseEntry),
    })
    setTreeActionName(type === 'file' ? 'untitled.txt' : 'new-folder')
  }

  function beginRenameEntry(entry: Nullable<WorkbenchDirectoryEntry> = selectedEntry): void {
    if (!entry) {
      return
    }

    setPendingTreeAction({
      kind: 'rename',
      basePath: getParentPath(entry.path),
      entryPath: entry.path,
      entryType: entry.type,
    })
    setTreeActionName(entry.name)
  }

  async function createTreeEntry(
    type: WorkbenchDirectoryEntry['type'],
    parentEntry: Nullable<WorkbenchDirectoryEntry>,
    name: string
  ): Promise<Nullable<WorkbenchDirectoryEntry>> {
    if (!activeProject || isMutatingTree) {
      return null
    }

    const owningProject = activeProject
    const owningProjectId = owningProject.id

    const normalizedName = name.trim()
    if (!normalizedName) {
      messageLatest.current.warning({
        title: tLatest.current('workbench.entryNameRequired'),
      })
      return null
    }

    try {
      setIsMutatingTree(true)
      const result = Result.unwrap(
        await rendererIpc.workbench.createWorkbenchEntry({
          projectRoot: owningProject.rootPath,
          parentPath: getTreeActionBasePathForEntry(parentEntry),
          name: normalizedName,
          type,
        })
      )

      if (activeProjectRef.current?.id !== owningProjectId) {
        return null
      }

      onTreeChangedLatest.current()
      await refreshMutationParentLatest.current(result.parentPath)
      setSelectedEntryPathLatest.current(result.entry.path)
      resetTreeAction()
      resetSearchLatest.current()
      messageLatest.current.success({
        title: tLatest.current('workbench.createSucceeded'),
      })
      return result.entry
    } catch (error) {
      if (activeProjectRef.current?.id !== owningProjectId) {
        return null
      }

      const appError = AppError.from(error)
      messageLatest.current.error({
        title: tLatest.current('workbench.treeMutationFailed'),
        description: appError.message,
      })
      return null
    } finally {
      setIsMutatingTree(false)
    }
  }

  async function renameTreeEntry(
    entry: WorkbenchDirectoryEntry,
    name: string
  ): Promise<Nullable<WorkbenchDirectoryEntry>> {
    if (!activeProject || isMutatingTree || entry.path === ROOT_PATH) {
      return null
    }

    const owningProject = activeProject
    const owningProjectId = owningProject.id

    const normalizedName = name.trim()
    if (!normalizedName) {
      messageLatest.current.warning({
        title: tLatest.current('workbench.entryNameRequired'),
      })
      return null
    }

    if (normalizedName === entry.name) {
      return entry
    }

    if (!ensureNoUnsavedFilesInPath(entry.path)) {
      return null
    }

    try {
      setIsMutatingTree(true)
      const result = Result.unwrap(
        await rendererIpc.workbench.renameWorkbenchEntry({
          projectRoot: owningProject.rootPath,
          path: entry.path,
          newName: normalizedName,
        })
      )

      if (activeProjectRef.current?.id !== owningProjectId) {
        return null
      }

      onTreeChangedLatest.current()
      await refreshMutationParentLatest.current(result.parentPath)
      setSelectedEntryPathLatest.current(result.entry.path)
      resetTreeAction()
      resetSearchLatest.current()

      if (entry.type === 'directory') {
        pruneTreeCacheLatest.current(entry.path)
      }

      moveOpenEntryPathLatest.current(entry.path, result.entry.path, result.entry.modifiedAt)
      messageLatest.current.success({
        title: tLatest.current('workbench.renameSucceeded'),
      })
      return result.entry
    } catch (error) {
      if (activeProjectRef.current?.id !== owningProjectId) {
        return null
      }

      const appError = AppError.from(error)
      messageLatest.current.error({
        title: tLatest.current('workbench.treeMutationFailed'),
        description: appError.message,
      })
      return null
    } finally {
      setIsMutatingTree(false)
    }
  }

  async function moveTreeEntries(
    entries: WorkbenchDirectoryEntry[],
    parentEntry: Nullable<WorkbenchDirectoryEntry>
  ): Promise<void> {
    if (!activeProject || isMutatingTree) {
      return
    }

    const owningProject = activeProject
    const owningProjectId = owningProject.id

    const movableEntries = entries
      .filter((entry) => entry.path !== ROOT_PATH)
      .filter(
        (entry, _index, allEntries) =>
          !allEntries.some(
            (candidate) =>
              candidate.path !== entry.path && isSameOrChildPath(entry.path, candidate.path)
          )
      )
    if (!movableEntries.length) {
      return
    }

    for (const entry of movableEntries) {
      if (!ensureNoUnsavedFilesInPath(entry.path)) {
        return
      }
    }

    try {
      setIsMutatingTree(true)
      const movedResults: Array<{
        source: WorkbenchDirectoryEntry
        result: WorkbenchMoveEntryResult
      }> = []
      for (const entry of movableEntries) {
        const result = Result.unwrap(
          await rendererIpc.workbench.moveWorkbenchEntry({
            projectRoot: owningProject.rootPath,
            path: entry.path,
            parentPath: parentEntry?.path ?? ROOT_PATH,
            name: entry.name,
          })
        )
        movedResults.push({ source: entry, result })
      }

      if (activeProjectRef.current?.id !== owningProjectId) {
        return
      }

      onTreeChangedLatest.current()
      const parentsToRefresh = new Set<string>()
      for (const { source, result } of movedResults) {
        parentsToRefresh.add(result.previousParentPath)
        parentsToRefresh.add(result.parentPath)
        if (source.type === 'directory') {
          pruneTreeCacheLatest.current(result.previousPath)
        }
        moveOpenEntryPathLatest.current(result.previousPath, result.entry.path, result.entry.modifiedAt)
      }

      await Promise.all(
        [...parentsToRefresh].map((parentPath) => refreshMutationParentLatest.current(parentPath))
      )
      const lastMovedEntry = movedResults.at(-1)?.result.entry
      setSelectedEntryPathLatest.current((isPresent(lastMovedEntry?.path) ? lastMovedEntry?.path : null))
      resetTreeAction()
      resetSearchLatest.current()
      messageLatest.current.success({
        title: tLatest.current('workbench.moveSucceeded'),
      })
    } catch (error) {
      if (activeProjectRef.current?.id !== owningProjectId) {
        return
      }

      const appError = AppError.from(error)
      messageLatest.current.error({
        title: tLatest.current('workbench.treeMutationFailed'),
        description: appError.message,
      })
    } finally {
      setIsMutatingTree(false)
    }
  }

  async function deleteTreeEntries(entries: WorkbenchDirectoryEntry[]): Promise<void> {
    if (!activeProject || isMutatingTree) {
      return
    }

    const owningProject = activeProject
    const owningProjectId = owningProject.id

    const deletableEntries = entries.filter((entry) => entry.path !== ROOT_PATH)
    if (!deletableEntries.length) {
      return
    }

    for (const entry of deletableEntries) {
      if (!ensureNoUnsavedFilesInPath(entry.path)) {
        return
      }
    }

    const confirmed = window.confirm(
      deletableEntries.length === 1
        ? tLatest.current('workbench.deleteConfirm', { name: deletableEntries[0]?.name ?? '' })
        : tLatest.current('workbench.deleteManyConfirm', { count: deletableEntries.length })
    )
    if (!confirmed) {
      return
    }

    try {
      setIsMutatingTree(true)
      const deletedResults: WorkbenchDeleteEntryResult[] = []
      for (const entry of deletableEntries) {
        const result = Result.unwrap(
          await rendererIpc.workbench.deleteWorkbenchEntry({
            projectRoot: owningProject.rootPath,
            path: entry.path,
          })
        )
        deletedResults.push(result)
      }

      if (activeProjectRef.current?.id !== owningProjectId) {
        return
      }

      onTreeChangedLatest.current()
      const parentsToRefresh = new Set<string>()
      for (const result of deletedResults) {
        parentsToRefresh.add(result.parentPath)
        pruneTreeCacheLatest.current(result.deletedPath)
        closeOpenEntryPathLatest.current(result.deletedPath)
      }

      await Promise.all(
        [...parentsToRefresh].map((parentPath) => refreshMutationParentLatest.current(parentPath))
      )
      setSelectedEntryPathLatest.current(null)
      resetTreeAction()
      resetSearchLatest.current()
      messageLatest.current.success({
        title: tLatest.current('workbench.deleteSucceeded'),
      })
    } catch (error) {
      if (activeProjectRef.current?.id !== owningProjectId) {
        return
      }

      const appError = AppError.from(error)
      messageLatest.current.error({
        title: tLatest.current('workbench.treeMutationFailed'),
        description: appError.message,
      })
    } finally {
      setIsMutatingTree(false)
    }
  }

  async function submitTreeAction(): Promise<void> {
    if (!activeProject || !pendingTreeAction || isMutatingTree) {
      return
    }

    const name = treeActionName.trim()
    if (!name) {
      messageLatest.current.warning({
        title: tLatest.current('workbench.entryNameRequired'),
      })
      return
    }

    if (
      pendingTreeAction.kind === 'rename' &&
      pendingTreeAction.entryPath &&
      !ensureNoUnsavedFilesInPath(pendingTreeAction.entryPath)
    ) {
      return
    }

    const owningProject = activeProject
    const owningProjectId = owningProject.id
    const actionSnapshot = pendingTreeAction

    try {
      setIsMutatingTree(true)
      const result =
        actionSnapshot.kind === 'rename'
          ? Result.unwrap(
              await rendererIpc.workbench.renameWorkbenchEntry({
                projectRoot: owningProject.rootPath,
                path: actionSnapshot.entryPath ?? '',
                newName: name,
              })
            )
          : Result.unwrap(
              await rendererIpc.workbench.createWorkbenchEntry({
                projectRoot: owningProject.rootPath,
                parentPath: actionSnapshot.basePath,
                name,
                type: actionSnapshot.kind === 'create-file' ? 'file' : 'directory',
              })
            )

      if (activeProjectRef.current?.id !== owningProjectId) {
        return
      }

      onTreeChangedLatest.current()
      await refreshMutationParentLatest.current(result.parentPath)
      setSelectedEntryPathLatest.current(result.entry.path)
      resetTreeAction()
      resetSearchLatest.current()

      if (actionSnapshot.kind === 'create-file') {
        await selectFileLatest.current(result.entry.path)
      } else if (actionSnapshot.kind === 'rename') {
        const previousPath = actionSnapshot.entryPath
        if (previousPath && actionSnapshot.entryType === 'directory') {
          pruneTreeCacheLatest.current(previousPath)
        }

        if (previousPath) {
          moveOpenEntryPathLatest.current(previousPath, result.entry.path, result.entry.modifiedAt)
        }
      }

      messageLatest.current.success({
        title:
          actionSnapshot.kind === 'rename'
            ? tLatest.current('workbench.renameSucceeded')
            : tLatest.current('workbench.createSucceeded'),
      })
    } catch (error) {
      if (activeProjectRef.current?.id !== owningProjectId) {
        return
      }

      const appError = AppError.from(error)
      messageLatest.current.error({
        title: tLatest.current('workbench.treeMutationFailed'),
        description: appError.message,
      })
    } finally {
      setIsMutatingTree(false)
    }
  }

  async function deleteSelectedEntry(
    entry: Nullable<WorkbenchDirectoryEntry> = selectedEntry
  ): Promise<void> {
    if (!activeProject || !entry || isMutatingTree) {
      return
    }

    if (!ensureNoUnsavedFilesInPath(entry.path)) {
      return
    }

    if (!window.confirm(tLatest.current('workbench.deleteConfirm', { name: entry.name }))) {
      return
    }

    const owningProject = activeProject
    const owningProjectId = owningProject.id

    try {
      setIsMutatingTree(true)
      const result = Result.unwrap(
        await rendererIpc.workbench.deleteWorkbenchEntry({
          projectRoot: owningProject.rootPath,
          path: entry.path,
        })
      )

      if (activeProjectRef.current?.id !== owningProjectId) {
        return
      }

      onTreeChangedLatest.current()
      pruneTreeCacheLatest.current(result.deletedPath)
      await refreshMutationParentLatest.current(result.parentPath)
      setSelectedEntryPathLatest.current(null)
      resetTreeAction()
      resetSearchLatest.current()

      closeOpenEntryPathLatest.current(result.deletedPath)

      messageLatest.current.success({
        title: tLatest.current('workbench.deleteSucceeded'),
      })
    } catch (error) {
      if (activeProjectRef.current?.id !== owningProjectId) {
        return
      }

      const appError = AppError.from(error)
      messageLatest.current.error({
        title: tLatest.current('workbench.treeMutationFailed'),
        description: appError.message,
      })
    } finally {
      setIsMutatingTree(false)
    }
  }

  return {
    pendingTreeAction,
    treeActionName,
    isMutatingTree,
    setTreeActionName,
    beginCreateEntry,
    beginRenameEntry,
    createTreeEntry,
    renameTreeEntry,
    moveTreeEntries,
    deleteTreeEntries,
    resetTreeAction,
    submitTreeAction,
    deleteSelectedEntry,
  }
}
