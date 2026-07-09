import { useMemo, useState } from 'react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type {
  WorkbenchDirectoryEntry, WorkbenchListDirectoryResult, WorkbenchReadFileResult, } from '@velaros/core/types'

import { useLatest, useMemoizedFn } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { getWorkbenchPathAncestorDirectories } from '@/features/workbench/models/files/workbenchPathModel'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import {
  findEntryByPath,
  isSameOrChildPath,
  isWorkbenchTreeRoot,
  ROOT_PATH,
} from '@/features/workbench/models/shared/workbenchUtils'
import { rendererIpc } from '@/ipc'

const WORKBENCH_TREE_DIRECTORY_LIMIT = 5000
const EMPTY_ROOT_ENTRIES: WorkbenchDirectoryEntry[] = []

interface UseWorkbenchTreeControllerOptions {
  activeProject: Nullable<WorkbenchProject>
}

export interface WorkbenchTreeLoadOptions {
  quiet?: boolean
  replace?: boolean
}

export function useWorkbenchTreeController({ activeProject }: UseWorkbenchTreeControllerOptions) {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const activeProjectRef = useLatest(activeProject)

  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set([ROOT_PATH]))
  const [childrenByPath, setChildrenByPath] = useState<Map<string, WorkbenchDirectoryEntry[]>>(
    () => new Map()
  )
  const childrenByPathRef = useLatest(childrenByPath)
  const [selectedEntryPath, setSelectedEntryPath] = useState<Nullable<string>>(null)
  const [isLoadingTree, setIsLoadingTree] = useState(false)

  const rootEntries = childrenByPath.get(ROOT_PATH) ?? EMPTY_ROOT_ENTRIES
  const selectedEntry = useMemo(
    () => findEntryByPath(childrenByPath, selectedEntryPath),
    [childrenByPath, selectedEntryPath]
  )

  const loadDirectory = useMemoizedFn(
    async (
      project: WorkbenchProject,
      path: string,
      options: WorkbenchTreeLoadOptions = {}
    ): Promise<Nullable<WorkbenchListDirectoryResult>> => {
      const owningProjectId = project.id

      try {
        const result = Result.unwrap(
          await rendererIpc.workbench.listWorkbenchDirectory({
            projectRoot: project.rootPath,
            path,
            includeHidden: true,
            limit: WORKBENCH_TREE_DIRECTORY_LIMIT,
          })
        )

        if (activeProjectRef.current?.id !== owningProjectId) return null

        setChildrenByPath((current) => {
          const next = options.replace
            ? new Map<string, WorkbenchDirectoryEntry[]>()
            : new Map(current)
          next.set(result.path, result.entries)
          return next
        })
        return result
      } catch (error) {
        if (activeProjectRef.current?.id !== owningProjectId) return null

        const appError = AppError.from(error)
        if (!options.quiet) {
          messageLatest.current.error({
            title: tLatest.current('workbench.loadDirectoryFailed'),
            description: appError.message,
          })
        }
        return null
      }
    }
  )

  const loadRootDirectory = useMemoizedFn(async (project: WorkbenchProject): Promise<void> => {
    const owningProjectId = project.id

    try {
      setIsLoadingTree(true)
      await loadDirectory(project, ROOT_PATH, { replace: true })
    } finally {
      if (activeProjectRef.current?.id === owningProjectId) {
        setIsLoadingTree(false)
      }
    }
  })

  const resetTree = useMemoizedFn((): void => {
    setExpandedPaths(new Set([ROOT_PATH]))
    setChildrenByPath(new Map())
    setSelectedEntryPath(null)
    setIsLoadingTree(false)
  })

  const refreshRootDirectory = useMemoizedFn(async (): Promise<void> => {
    if (!activeProject) return

    await loadRootDirectory(activeProject)
  })

  const refreshLoadedDirectories = useMemoizedFn(async (): Promise<void> => {
    if (!activeProject) return

    const loadedPaths = [...childrenByPathRef.current.keys()]
    if (loadedPaths.isEmpty) {
      await loadDirectory(activeProject, ROOT_PATH)
      return
    }

    await Promise.all(loadedPaths.map((path) => loadDirectory(activeProject, path)))
  })

  const restoreExpandedPaths = useMemoizedFn(async (
    paths: readonly string[],
    options: Pick<WorkbenchTreeLoadOptions, 'quiet'> = {}
  ): Promise<void> => {
    if (!activeProject) return

    const normalized = new Set<string>([ROOT_PATH])
    for (const path of paths) {
      const trimmed = path.trim()
      if (!trimmed) continue
      normalized.add(trimmed)
    }

    setExpandedPaths(normalized)

    const sortedPaths = [...normalized].sort(
      (left, right) => left.split('/').length - right.split('/').length
    )

    for (const path of sortedPaths) {
      await loadDirectory(activeProject, path, options)
    }
  })

  const toggleDirectory = useMemoizedFn(async (path: string): Promise<void> => {
    if (!activeProject) return

    setSelectedEntryPath(path)
    const isExpanded = expandedPaths.has(path)
    if (isExpanded) {
      if (isWorkbenchTreeRoot({ path })) return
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
  })

  const setDirectoryOpen = useMemoizedFn(async (path: string, open: boolean): Promise<void> => {
    if (!activeProject) return

    setSelectedEntryPath(path)
    if (!open) {
      if (isWorkbenchTreeRoot({ path })) return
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
  })

  const openDirectory = useMemoizedFn(async (path: string): Promise<void> => {
    setSelectedEntryPath(path)
    setExpandedPaths((current) => new Set(current).add(path))
    if (activeProject && !childrenByPath.has(path)) {
      await loadDirectory(activeProject, path)
    }
  })

  const revealEntryPath = useMemoizedFn(async (
    path: string,
    options: Pick<WorkbenchTreeLoadOptions, 'quiet'> = {}
  ): Promise<void> => {
    if (!activeProject) return

    const ancestorDirectories = getWorkbenchPathAncestorDirectories(path)
    setSelectedEntryPath(path)
    setExpandedPaths((current) => {
      const next = new Set(current)
      ancestorDirectories.forEach((directoryPath) => next.add(directoryPath))
      return next
    })

    for (const directoryPath of ancestorDirectories) {
      await loadDirectory(activeProject, directoryPath, options)
    }
  })

  const pruneTreeCache = useMemoizedFn((path: string): void => {
    setChildrenByPath((current) => {
      const next = new Map(current)
      for (const key of current.keys()) {
        if (isSameOrChildPath(key, path)) {
          next.delete(key)
        }
      }
      return next
    })
  })

  const refreshMutationParent = useMemoizedFn(async (parentPath: string): Promise<void> => {
    if (!activeProject) return

    setExpandedPaths((current) => new Set(current).add(parentPath))
    await loadDirectory(activeProject, parentPath)
  })

  const refreshTreeFileMetadata = useMemoizedFn((file: WorkbenchReadFileResult): void => {
    setChildrenByPath((current) => {
      const next = new Map(current)

      for (const [directoryPath, entries] of current) {
        let changed = false
        const nextEntries = entries.map((entry) => {
          if (entry.path !== file.path) return entry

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
  })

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
    refreshLoadedDirectories,
    restoreExpandedPaths,
    toggleDirectory,
    setDirectoryOpen,
    openDirectory,
    revealEntryPath,
    pruneTreeCache,
    refreshMutationParent,
    refreshTreeFileMetadata,
  }
}
