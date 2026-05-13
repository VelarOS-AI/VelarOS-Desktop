import { useCallback, useEffect, useMemo, useState } from 'react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { WorkbenchIndexProjectResult } from '@shared/types'
import type { WorkbenchOpenFileSnapshot } from '@/features/workbench/models/project/workbenchProjectContextIndex'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import { fileLanguage } from '@/features/workbench/models/shared/workbenchUtils'

import { useStableGlobalMessageTranslate, useLatest, useMonotonicAsyncRequest } from '@hooks/generic'
interface UseWorkbenchProjectIndexControllerOptions {
  activeProject: WorkbenchProject | null
}

export function useWorkbenchProjectIndexController({
  activeProject,
}: UseWorkbenchProjectIndexControllerOptions) {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [projectIndexResult, setProjectIndexResult] =
    useState<WorkbenchIndexProjectResult | null>(null)
  const [isIndexingProject, setIsIndexingProject] = useState(false)
  const { completeIfActive, abandonInFlightRequests, start, isActive } = useMonotonicAsyncRequest()
  const activeProjectRef = useLatest(activeProject)

  const indexedFileSnapshots = useMemo<WorkbenchOpenFileSnapshot[]>(
    () =>
      projectIndexResult?.files.map((file) => ({
        path: file.path,
        content: file.content,
        language: fileLanguage(file.path),
      })) ?? [],
    [projectIndexResult]
  )

  const resetProjectIndex = useCallback((): void => {
    abandonInFlightRequests()
    setProjectIndexResult(null)
    setIsIndexingProject(false)
  }, [abandonInFlightRequests])

  const refreshProjectIndex = useCallback(async (): Promise<void> => {
    if (!activeProject) {
      resetProjectIndex()
      return
    }

    const owningProjectId = activeProject.id
    const owningProjectRoot = activeProject.rootPath

    const generation = start()
    setIsIndexingProject(true)

    try {
      const result = Result.unwrap(
        await window.api.indexWorkbenchProject({
          projectRoot: owningProjectRoot,
          maxDepth: 4,
          maxFiles: 120,
          maxFileBytes: 160_000,
          maxCharsPerFile: 24_000,
        }),
      )

      if (
        !isActive(generation) ||
        activeProjectRef.current?.id !== owningProjectId
      ) {
        return
      }

      setProjectIndexResult(result)
    } catch (error) {
      const appError = AppError.from(error)
      if (
        !isActive(generation) ||
        activeProjectRef.current?.id !== owningProjectId
      ) {
        return
      }

      setProjectIndexResult(null)
      messageLatest.current.warning({
        title: tLatest.current('workbench.indexProjectFailed'),
        description: appError.message,
      })
    } finally {
      completeIfActive(generation, () => setIsIndexingProject(false))
    }
  }, [activeProject, completeIfActive, isActive, resetProjectIndex, start])

  useEffect(() => {
    if (!activeProject) {
      resetProjectIndex()
      return
    }

    void refreshProjectIndex()
  }, [activeProject?.id, refreshProjectIndex, resetProjectIndex])

  return {
    projectIndexResult,
    indexedFileSnapshots,
    isIndexingProject,
    refreshProjectIndex,
    resetProjectIndex,
  }
}
