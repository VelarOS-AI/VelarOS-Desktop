import { useRef } from 'react'

import { AppError } from '@shared/error'
import { useMemoizedFn } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import { rendererIpc } from '@/ipc'
export function useWorkbenchProjectWindowActions(): {
  openProjectWindow: (project: WorkbenchProject) => Promise<void>
} {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const latestOpenWorkbenchWindowProjectRef = useRef<string | null>(null)

  const openProjectWindow = useMemoizedFn(async (project: WorkbenchProject): Promise<void> => {
    const owningProjectId = project.id
    latestOpenWorkbenchWindowProjectRef.current = owningProjectId

    try {
      await rendererIpc.app.openWorkbenchWindow({ projectId: project.id, projectName: project.name })
    } catch (error) {
      if (latestOpenWorkbenchWindowProjectRef.current !== owningProjectId) {
        return
      }

      const appError = AppError.from(error)
      messageLatest.current.error({
        title: tLatest.current('workbench.openProjectWindowFailed'),
        description: appError.message,
      })
    }
  })

  return {
    openProjectWindow,
  }
}
