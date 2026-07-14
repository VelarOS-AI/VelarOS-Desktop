import { AppError } from '@velaros/core/error'

import { useMemoizedFn } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { resolveWorkbenchProjectForRootPath } from '@/features/workbench/models/project/workbenchProjectResolution'
import { readWorkbenchProjects } from '@/features/workbench/models/project/workbenchProjects'
import { rendererIpc } from '@/ipc'

export function useOpenWorkbenchProjectFromWorkspaceRoot(
  workspaceRootPath: LooseOptional<string>
): () => Promise<void> {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()

  return useMemoizedFn(async (): Promise<void> => {
    if (!workspaceRootPath) return

    try {
      const resolution = resolveWorkbenchProjectForRootPath(
        workspaceRootPath,
        readWorkbenchProjects()
      )
      await rendererIpc.app.openWorkbenchWindow({
        projectId: resolution.created ? null : resolution.project.id,
        projectRootPath: resolution.created ? resolution.project.rootPath : null,
        projectName: resolution.project.name,
      })
    } catch (error) {
      const appError = AppError.from(error)
      messageLatest.current.error({
        title: tLatest.current('workbench.openProjectWindowFailed'),
        description: appError.message,
      })
    }
  })
}
