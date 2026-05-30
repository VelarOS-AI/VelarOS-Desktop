import { useCallback, useEffect, useMemo, useState } from 'react'

import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { WorkbenchIndexProjectResult, WorkbenchProjectAiIndexStatus } from '@shared/types'
import { useLatest, useMonotonicAsyncRequest } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import type { WorkbenchOpenFileSnapshot } from '@/features/workbench/models/project/workbenchProjectContextIndex'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import { fileLanguage } from '@/features/workbench/models/shared/workbenchUtils'
import { rendererIpc } from '@/ipc'

const log = Log.tag('workbench-project-index-controller')

function normalizeProjectRoot(root: LooseOptional<string>): Nullable<string> {
  const normalized = root?.trim().replace(/\\/g, '/').replace(/\/+$/, '') ?? ''
  return normalized ? normalized : null
}

interface UseWorkbenchProjectIndexControllerOptions {
  activeProject: Nullable<WorkbenchProject>
}

export function useWorkbenchProjectIndexController({
  activeProject,
}: UseWorkbenchProjectIndexControllerOptions) {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [projectIndexResult, setProjectIndexResult] = useState<Nullable<WorkbenchIndexProjectResult>>(
    null
  )
  const [projectAiIndexStatus, setProjectAiIndexStatus] =
    useState<Nullable<WorkbenchProjectAiIndexStatus>>(null)
  const [isIndexingProject, setIsIndexingProject] = useState(false)
  const [isStartingProjectAiIndex, setIsStartingProjectAiIndex] = useState(false)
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
    setProjectAiIndexStatus(null)
    setIsIndexingProject(false)
    setIsStartingProjectAiIndex(false)
  }, [abandonInFlightRequests])

  const refreshProjectAiIndexStatus = useCallback(async (): Promise<void> => {
    const owningProject = activeProjectRef.current
    if (!owningProject) {
      setProjectAiIndexStatus(null)
      return
    }

    try {
      const result = Result.unwrap(
        await rendererIpc.workbench.getWorkbenchProjectAiIndexStatus({
          projectRoot: owningProject.rootPath,
        })
      )

      if (activeProjectRef.current?.id !== owningProject.id) {
        return
      }

      setProjectAiIndexStatus(result)
    } catch (error) {
      log.debug('刷新项目 AI 索引状态失败，清空当前状态', {
        projectId: owningProject.id,
        rootPath: owningProject.rootPath,
        error: String(error),
      })
      if (activeProjectRef.current?.id === owningProject.id) {
        setProjectAiIndexStatus(null)
      }
    }
  }, [activeProjectRef])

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
        await rendererIpc.workbench.indexWorkbenchProject({
          projectRoot: owningProjectRoot,
          maxDepth: 4,
          maxFiles: 120,
          maxFileBytes: 160_000,
          maxCharsPerFile: 24_000,
        })
      )

      if (!isActive(generation) || activeProjectRef.current?.id !== owningProjectId) {
        return
      }

      setProjectIndexResult(result)
      void refreshProjectAiIndexStatus()
    } catch (error) {
      const appError = AppError.from(error)
      if (!isActive(generation) || activeProjectRef.current?.id !== owningProjectId) {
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
  }, [
    activeProject,
    completeIfActive,
    isActive,
    refreshProjectAiIndexStatus,
    resetProjectIndex,
    start,
  ])

  const startProjectAiIndex = useCallback(
    async (force = true, forceCodeGraph = false): Promise<void> => {
      const owningProject = activeProjectRef.current
      if (!owningProject) {
        return
      }

      setIsStartingProjectAiIndex(true)
      setProjectAiIndexStatus((current) =>
        current
          ? {
              ...current,
              status: 'indexing',
              phase: 'scanning-project',
              startedAt: Date.now(),
              updatedAt: Date.now(),
              error: null,
            }
          : current
      )

      try {
        const result = Result.unwrap(
          await rendererIpc.workbench.startWorkbenchProjectAiIndex({
            projectRoot: owningProject.rootPath,
            maxDepth: 4,
            maxFiles: 120,
            maxFileBytes: 160_000,
            maxCharsPerFile: 24_000,
            force,
            forceCodeGraph,
          })
        )

        if (activeProjectRef.current?.id !== owningProject.id) {
          return
        }

        setProjectIndexResult(result.projectIndex)
        setProjectAiIndexStatus(result.status)
      } catch (error) {
        const appError = AppError.from(error)
        if (activeProjectRef.current?.id !== owningProject.id) {
          return
        }

        messageLatest.current.error({
          title: tLatest.current('workbench.aiIndexStartFailed'),
          description: appError.message,
        })
        void refreshProjectAiIndexStatus()
      } finally {
        if (activeProjectRef.current?.id === owningProject.id) {
          setIsStartingProjectAiIndex(false)
        }
      }
    },
    [activeProjectRef, messageLatest, refreshProjectAiIndexStatus, tLatest]
  )

  useEffect(() => {
    if (!activeProject) {
      resetProjectIndex()
      return
    }

    void refreshProjectIndex()
  }, [activeProject?.id, refreshProjectIndex, resetProjectIndex])

  useEffect(
    () =>
      rendererIpc.workbench.onWorkbenchProjectAiIndexStatusChanged((event) => {
        const currentProject = activeProjectRef.current
        if (
          !currentProject ||
          normalizeProjectRoot(currentProject.rootPath) !==
            normalizeProjectRoot(event.status.projectRoot)
        ) {
          return
        }

        setProjectAiIndexStatus(event.status)
      }),
    [activeProjectRef]
  )

  return {
    projectIndexResult,
    projectAiIndexStatus,
    indexedFileSnapshots,
    isIndexingProject,
    isStartingProjectAiIndex,
    refreshProjectIndex,
    refreshProjectAiIndexStatus,
    startProjectAiIndex,
    resetProjectIndex,
  }
}
