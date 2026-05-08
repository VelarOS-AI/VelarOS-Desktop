import { useState } from 'react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type {
  WorkbenchDeleteEntryResult,
  WorkbenchDirectoryEntry,
  WorkbenchMoveEntryResult,
} from '@shared/types'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import type { PendingTreeAction } from '@/features/workbench/types/workbenchTypes'
import { ROOT_PATH, getParentPath, isSameOrChildPath } from '@/features/workbench/models/shared/workbenchUtils'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'

interface UseWorkbenchMutationControllerOptions {
  activeProject: WorkbenchProject | null
  selectedEntry: WorkbenchDirectoryEntry | null
  selectedEntryPath: string | null
  ensureNoUnsavedFilesInPath: (path: string) => boolean
  selectFile: (path: string) => Promise<void>
  moveOpenEntryPath: (previousPath: string, nextPath: string, modifiedAt?: number | null) => void
  closeOpenEntryPath: (path: string) => void
  setSelectedEntryPath: (path: string | null) => void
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
  const { t } = useI18n()
  const message = useGlobalMessage()
  const [pendingTreeAction, setPendingTreeAction] = useState<PendingTreeAction | null>(null)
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

  function getTreeActionBasePathForEntry(entry: WorkbenchDirectoryEntry | null): string {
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
    baseEntry: WorkbenchDirectoryEntry | null = null
  ): void {
    setPendingTreeAction({
      kind: type === 'file' ? 'create-file' : 'create-directory',
      basePath: getTreeActionBasePathForEntry(baseEntry),
    })
    setTreeActionName(type === 'file' ? 'untitled.txt' : 'new-folder')
  }

  function beginRenameEntry(entry: WorkbenchDirectoryEntry | null = selectedEntry): void {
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
    parentEntry: WorkbenchDirectoryEntry | null,
    name: string
  ): Promise<WorkbenchDirectoryEntry | null> {
    if (!activeProject || isMutatingTree) {
      return null
    }

    const normalizedName = name.trim()
    if (!normalizedName) {
      message.warning({
        title: t('workbench.entryNameRequired'),
      })
      return null
    }

    try {
      setIsMutatingTree(true)
      const result = Result.unwrap(
        await window.api.createWorkbenchEntry({
          projectRoot: activeProject.rootPath,
          parentPath: getTreeActionBasePathForEntry(parentEntry),
          name: normalizedName,
          type,
        })
      )

      onTreeChanged()
      await refreshMutationParent(result.parentPath)
      setSelectedEntryPath(result.entry.path)
      resetTreeAction()
      resetSearch()
      message.success({
        title: t('workbench.createSucceeded'),
      })
      return result.entry
    } catch (error) {
      const appError = AppError.from(error)
      message.error({
        title: t('workbench.treeMutationFailed'),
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
  ): Promise<WorkbenchDirectoryEntry | null> {
    if (!activeProject || isMutatingTree || entry.path === ROOT_PATH) {
      return null
    }

    const normalizedName = name.trim()
    if (!normalizedName) {
      message.warning({
        title: t('workbench.entryNameRequired'),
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
        await window.api.renameWorkbenchEntry({
          projectRoot: activeProject.rootPath,
          path: entry.path,
          newName: normalizedName,
        })
      )

      onTreeChanged()
      await refreshMutationParent(result.parentPath)
      setSelectedEntryPath(result.entry.path)
      resetTreeAction()
      resetSearch()

      if (entry.type === 'directory') {
        pruneTreeCache(entry.path)
      }

      moveOpenEntryPath(entry.path, result.entry.path, result.entry.modifiedAt)
      message.success({
        title: t('workbench.renameSucceeded'),
      })
      return result.entry
    } catch (error) {
      const appError = AppError.from(error)
      message.error({
        title: t('workbench.treeMutationFailed'),
        description: appError.message,
      })
      return null
    } finally {
      setIsMutatingTree(false)
    }
  }

  async function moveTreeEntries(
    entries: WorkbenchDirectoryEntry[],
    parentEntry: WorkbenchDirectoryEntry | null
  ): Promise<void> {
    if (!activeProject || isMutatingTree) {
      return
    }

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
          await window.api.moveWorkbenchEntry({
            projectRoot: activeProject.rootPath,
            path: entry.path,
            parentPath: parentEntry?.path ?? ROOT_PATH,
            name: entry.name,
          })
        )
        movedResults.push({ source: entry, result })
      }

      onTreeChanged()
      const parentsToRefresh = new Set<string>()
      for (const { source, result } of movedResults) {
        parentsToRefresh.add(result.previousParentPath)
        parentsToRefresh.add(result.parentPath)
        if (source.type === 'directory') {
          pruneTreeCache(result.previousPath)
        }
        moveOpenEntryPath(result.previousPath, result.entry.path, result.entry.modifiedAt)
      }

      await Promise.all(
        [...parentsToRefresh].map((parentPath) => refreshMutationParent(parentPath))
      )
      const lastMovedEntry = movedResults.at(-1)?.result.entry
      setSelectedEntryPath(lastMovedEntry?.path ?? null)
      resetTreeAction()
      resetSearch()
      message.success({
        title: t('workbench.moveSucceeded'),
      })
    } catch (error) {
      const appError = AppError.from(error)
      message.error({
        title: t('workbench.treeMutationFailed'),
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
        ? t('workbench.deleteConfirm', { name: deletableEntries[0]?.name ?? '' })
        : t('workbench.deleteManyConfirm', { count: deletableEntries.length })
    )
    if (!confirmed) {
      return
    }

    try {
      setIsMutatingTree(true)
      const deletedResults: WorkbenchDeleteEntryResult[] = []
      for (const entry of deletableEntries) {
        const result = Result.unwrap(
          await window.api.deleteWorkbenchEntry({
            projectRoot: activeProject.rootPath,
            path: entry.path,
          })
        )
        deletedResults.push(result)
      }

      onTreeChanged()
      const parentsToRefresh = new Set<string>()
      for (const result of deletedResults) {
        parentsToRefresh.add(result.parentPath)
        pruneTreeCache(result.deletedPath)
        closeOpenEntryPath(result.deletedPath)
      }

      await Promise.all(
        [...parentsToRefresh].map((parentPath) => refreshMutationParent(parentPath))
      )
      setSelectedEntryPath(null)
      resetTreeAction()
      resetSearch()
      message.success({
        title: t('workbench.deleteSucceeded'),
      })
    } catch (error) {
      const appError = AppError.from(error)
      message.error({
        title: t('workbench.treeMutationFailed'),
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
      message.warning({
        title: t('workbench.entryNameRequired'),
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

    try {
      setIsMutatingTree(true)
      const result =
        pendingTreeAction.kind === 'rename'
          ? Result.unwrap(
              await window.api.renameWorkbenchEntry({
                projectRoot: activeProject.rootPath,
                path: pendingTreeAction.entryPath ?? '',
                newName: name,
              })
            )
          : Result.unwrap(
              await window.api.createWorkbenchEntry({
                projectRoot: activeProject.rootPath,
                parentPath: pendingTreeAction.basePath,
                name,
                type: pendingTreeAction.kind === 'create-file' ? 'file' : 'directory',
              })
            )

      onTreeChanged()
      await refreshMutationParent(result.parentPath)
      setSelectedEntryPath(result.entry.path)
      resetTreeAction()
      resetSearch()

      if (pendingTreeAction.kind === 'create-file') {
        await selectFile(result.entry.path)
      } else if (pendingTreeAction.kind === 'rename') {
        const previousPath = pendingTreeAction.entryPath
        if (previousPath && pendingTreeAction.entryType === 'directory') {
          pruneTreeCache(previousPath)
        }

        if (previousPath) {
          moveOpenEntryPath(previousPath, result.entry.path, result.entry.modifiedAt)
        }
      }

      message.success({
        title:
          pendingTreeAction.kind === 'rename'
            ? t('workbench.renameSucceeded')
            : t('workbench.createSucceeded'),
      })
    } catch (error) {
      const appError = AppError.from(error)
      message.error({
        title: t('workbench.treeMutationFailed'),
        description: appError.message,
      })
    } finally {
      setIsMutatingTree(false)
    }
  }

  async function deleteSelectedEntry(
    entry: WorkbenchDirectoryEntry | null = selectedEntry
  ): Promise<void> {
    if (!activeProject || !entry || isMutatingTree) {
      return
    }

    if (!ensureNoUnsavedFilesInPath(entry.path)) {
      return
    }

    if (!window.confirm(t('workbench.deleteConfirm', { name: entry.name }))) {
      return
    }

    try {
      setIsMutatingTree(true)
      const result = Result.unwrap(
        await window.api.deleteWorkbenchEntry({
          projectRoot: activeProject.rootPath,
          path: entry.path,
        })
      )
      onTreeChanged()
      pruneTreeCache(result.deletedPath)
      await refreshMutationParent(result.parentPath)
      setSelectedEntryPath(null)
      resetTreeAction()
      resetSearch()

      closeOpenEntryPath(result.deletedPath)

      message.success({
        title: t('workbench.deleteSucceeded'),
      })
    } catch (error) {
      const appError = AppError.from(error)
      message.error({
        title: t('workbench.treeMutationFailed'),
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
