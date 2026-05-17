import { useEffect, useMemo, useRef } from 'react'

import { useWorkspaceGitSummary } from '@hooks/workspace/useWorkspaceGitSummary'
import {
  buildWorkbenchGitChangeItems,
  buildWorkbenchGitDecorationMap,
} from '@/features/workbench/models/git/workbenchGitModel'
import { getWorkbenchSessionId, type WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'

interface UseWorkbenchGitStateOptions {
  activeProject: Nullable<WorkbenchProject>
  commandResult: unknown
  saveRevision: number
}

export function useWorkbenchGitState({
  activeProject,
  commandResult,
  saveRevision,
}: UseWorkbenchGitStateOptions) {
  const refreshedSaveRevisionRef = useRef(0)
  const sessionId = activeProject ? getWorkbenchSessionId(activeProject.id) : 'workbench:none'
  const {
    summary,
    isLoading,
    error,
    refresh,
  } = useWorkspaceGitSummary(sessionId, {
    enabled: !!activeProject,
  })
  const changeItems = useMemo(
    () => buildWorkbenchGitChangeItems(summary?.status?.entries ?? []),
    [summary?.status?.entries]
  )
  const decorations = useMemo(() => buildWorkbenchGitDecorationMap(changeItems), [changeItems])
  const topRefreshKey = `${saveRevision}:${summary?.status?.branch ?? ''}:${summary?.status?.changedFiles ?? 0}`

  useEffect(() => {
    if (!activeProject || !commandResult) {
      return
    }

    void refresh()
  }, [activeProject, commandResult, refresh])

  useEffect(() => {
    if (!saveRevision || refreshedSaveRevisionRef.current === saveRevision) {
      return
    }

    refreshedSaveRevisionRef.current = saveRevision
    void refresh()
  }, [refresh, saveRevision])

  return {
    changeItems,
    decorations,
    error,
    isLoading,
    refresh,
    sessionId,
    summary,
    topRefreshKey,
  }
}
