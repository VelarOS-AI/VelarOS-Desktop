import { useMemo, useState } from 'react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type {
  WorkbenchDirectoryEntry,
  WorkbenchListDirectoryResult,
  WorkbenchReadFileResult,
} from '@shared/types'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import { ROOT_PATH, findEntryByPath, isSameOrChildPath } from '@/features/workbench/models/shared/workbenchUtils'
import { getWorkbenchPathAncestorDirectories } from '@/features/workbench/models/files/workbenchPathModel'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'

const WORKBENCH_TREE_DIRECTORY_LIMIT = 5000

interface UseWorkbenchTreeControllerOptions {
  activeProject: WorkbenchProject | null
}

export function useWorkbenchTreeController({ activeProject }: UseWorkbenchTreeControllerOptions) {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set([ROOT_PATH]))
  const [childrenByPath, setChildrenByPath] = useState<Map<string, WorkbenchDirectoryEntry[]>>(
    () => new Map()
  )
  const [selectedEntryPath, setSelectedEntryPath] = useState<string | null>(null)
  const [isLoadingTree, setIsLoadingTree] = useState(false)

  const rootEntries = childrenByPath.get(ROOT_PATH) ?? []
  const selectedEntry = useMemo(
    () => findEntryByPath(childrenByPath, selectedEntryPath),
    [childrenByPath, selectedEntryPath]
  )

  async function loadDirectory(
    project: WorkbenchProject,
    path: string,
    options: { replace?: boolean } = {}
  ): Promise<WorkbenchListDirectoryResult | null> {
    try {
      const result = Result.unwrap(
        await window.api.listWorkbenchDirectory({
          projectRoot: project.rootPath,
          path,
          includeHidden: true,
          limit: WORKBENCH_TREE_DIRECTORY_LIMIT,
        })
      )
      setChildrenByPath((current) => {
        const next = options.replace
          ? new Map<string, WorkbenchDirectoryEntry[]>()
          : new Map(current)
        next.set(result.path, result.entries)
        return next
      })
      return result
    } catch (error) {
      const appError = AppError.from(error)
      message.error({
        title: t('workbench.loadDirectoryFailed'),
        description: appError.message,
      })
      return null
    }
  }

  async function loadRootDirectory(project: WorkbenchProject): Promise<void> {
    try {
      setIsLoadingTree(true)
      await loadDirectory(project, ROOT_PATH, { replace: true })
    } finally {
      setIsLoadingTree(false)
    }
  }

  function resetTree(): void {
    setExpandedPaths(new Set([ROOT_PATH]))
    setChildrenByPath(new Map())
    setSelectedEntryPath(null)
    setIsLoadingTree(false)
  }

  async function refreshRootDirectory(): Promise<void> {
    if (!activeProject) {
      return
    }

    await loadRootDirectory(activeProject)
  }

  async function toggleDirectory(path: string): Promise<void> {
    if (!activeProject) {
      return
    }

    setSelectedEntryPath(path)
    const isExpanded = expandedPaths.has(path)
    if (isExpanded) {
      setExpandedPaths((current) => {
        const next = new Set(current)
        next.delete(path)
        return next
      })
      return
    }

    setExpandedPaths((current) => new Set(current).add(path))
    if (!childrenByPath.has(path)) {
      await loadDirectory(activeProject, path)
    }
  }

  async function setDirectoryOpen(path: string, open: boolean): Promise<void> {
    if (!activeProject) {
      return
    }

    setSelectedEntryPath(path)
    if (!open) {
      setExpandedPaths((current) => {
        const next = new Set(current)
        next.delete(path)
        return next
      })
      return
    }

    setExpandedPaths((current) => new Set(current).add(path))
    if (!childrenByPath.has(path)) {
      await loadDirectory(activeProject, path)
    }
  }

  async function openDirectory(path: string): Promise<void> {
    setSelectedEntryPath(path)
    setExpandedPaths((current) => new Set(current).add(path))
    if (activeProject && !childrenByPath.has(path)) {
      await loadDirectory(activeProject, path)
    }
  }

  async function revealEntryPath(path: string): Promise<void> {
    if (!activeProject) {
      return
    }

    const ancestorDirectories = getWorkbenchPathAncestorDirectories(path)
    setSelectedEntryPath(path)
    setExpandedPaths((current) => {
      const next = new Set(current)
      ancestorDirectories.forEach((directoryPath) => next.add(directoryPath))
      return next
    })

    for (const directoryPath of ancestorDirectories) {
      await loadDirectory(activeProject, directoryPath)
    }
  }

  function pruneTreeCache(path: string): void {
    setChildrenByPath((current) => {
      const next = new Map(current)
      for (const key of current.keys()) {
        if (isSameOrChildPath(key, path)) {
          next.delete(key)
        }
      }
      return next
    })
  }

  async function refreshMutationParent(parentPath: string): Promise<void> {
    if (!activeProject) {
      return
    }

    setExpandedPaths((current) => new Set(current).add(parentPath))
    await loadDirectory(activeProject, parentPath)
  }

  function refreshTreeFileMetadata(file: WorkbenchReadFileResult): void {
    setChildrenByPath((current) => {
      const next = new Map(current)

      for (const [directoryPath, entries] of current) {
        let changed = false
        const nextEntries = entries.map((entry) => {
          if (entry.path !== file.path) {
            return entry
          }

          changed = true
          return {
            ...entry,
            size: file.size,
            modifiedAt: file.modifiedAt,
          }
        })

        if (changed) {
          next.set(directoryPath, nextEntries)
        }
      }

      return next
    })
  }

  return {
    rootEntries,
    selectedEntry,
    selectedEntryPath,
    expandedPaths,
    childrenByPath,
    isLoadingTree,
    setSelectedEntryPath,
    resetTree,
    loadRootDirectory,
    refreshRootDirectory,
    toggleDirectory,
    setDirectoryOpen,
    openDirectory,
    revealEntryPath,
    pruneTreeCache,
    refreshMutationParent,
    refreshTreeFileMetadata,
  }
}
