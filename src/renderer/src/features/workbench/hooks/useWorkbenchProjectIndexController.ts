import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { WorkbenchIndexProjectResult } from '@shared/types'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import type { WorkbenchOpenFileSnapshot } from '@/features/workbench/models/project/workbenchProjectContextIndex'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import { fileLanguage } from '@/features/workbench/models/shared/workbenchUtils'

interface UseWorkbenchProjectIndexControllerOptions {
  activeProject: WorkbenchProject | null
}

export function useWorkbenchProjectIndexController({
  activeProject,
}: UseWorkbenchProjectIndexControllerOptions) {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const [projectIndexResult, setProjectIndexResult] =
    useState<WorkbenchIndexProjectResult | null>(null)
  const [isIndexingProject, setIsIndexingProject] = useState(false)
  const indexRequestIdRef = useRef(0)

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
    indexRequestIdRef.current += 1
    setProjectIndexResult(null)
    setIsIndexingProject(false)
  }, [])

  const refreshProjectIndex = useCallback(async (): Promise<void> => {
    if (!activeProject) {
      resetProjectIndex()
      return
    }

    const requestId = indexRequestIdRef.current + 1
    indexRequestIdRef.current = requestId
    setIsIndexingProject(true)

    try {
      const result = Result.unwrap(
        await window.api.indexWorkbenchProject({
          projectRoot: activeProject.rootPath,
          maxDepth: 4,
          maxFiles: 120,
          maxFileBytes: 160_000,
          maxCharsPerFile: 24_000,
        })
      )

      if (indexRequestIdRef.current === requestId) {
        setProjectIndexResult(result)
      }
    } catch (error) {
      const appError = AppError.from(error)
      if (indexRequestIdRef.current === requestId) {
        setProjectIndexResult(null)
        message.warning({
          title: t('workbench.indexProjectFailed'),
          description: appError.message,
        })
      }
    } finally {
      if (indexRequestIdRef.current === requestId) {
        setIsIndexingProject(false)
      }
    }
  }, [activeProject, message, resetProjectIndex, t])

  useEffect(() => {
    if (!activeProject) {
      resetProjectIndex()
      return
    }

    void refreshProjectIndex()
  }, [activeProject?.id])

  return {
    projectIndexResult,
    indexedFileSnapshots,
    isIndexingProject,
    refreshProjectIndex,
    resetProjectIndex,
  }
}
