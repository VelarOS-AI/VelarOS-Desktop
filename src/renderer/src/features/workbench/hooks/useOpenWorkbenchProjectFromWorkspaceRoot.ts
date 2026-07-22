import { AppError } from '@velaros/core/error'
import { workbenchHost } from '@velaros/workbench/host'
import { resolveWorkbenchProjectForRootPath } from '@velaros/workbench/models/project/workbenchProjectResolution'
import { readWorkbenchProjects } from '@velaros/workbench/models/project/workbenchProjects'

import { useMemoizedFn } from '@hooks/generic'
import { useStableWorkbenchMessageTranslate } from '@/runtime/workbench/useStableWorkbenchMessaging'

export function useOpenWorkbenchProjectFromWorkspaceRoot(
  workspaceRootPath: LooseOptional<string>
): () => Promise<void> {
  const { messageLatest, tLatest } = useStableWorkbenchMessageTranslate()

  return useMemoizedFn(async (): Promise<void> => {
    if (!workspaceRootPath) return

    try {
      const resolution = resolveWorkbenchProjectForRootPath(
        workspaceRootPath,
        readWorkbenchProjects()
      )
      await workbenchHost.shell.openWorkbenchWindow({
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
