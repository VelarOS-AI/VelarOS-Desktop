import { useEffect, useRef } from 'react'

import { useMonotonicAsyncRequest } from '@hooks/generic'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'

interface UseWorkbenchStandaloneProjectSyncOptions {
  activeProject: WorkbenchProject | null
  lockedProjectId: string | null
  projects: WorkbenchProject[]
  standalone: boolean
  onOpenProject: (project: WorkbenchProject) => Promise<unknown>
}

export function useWorkbenchStandaloneProjectSync({
  activeProject,
  lockedProjectId,
  projects,
  standalone,
  onOpenProject,
}: UseWorkbenchStandaloneProjectSyncOptions): void {
  const lockedProjectOpenAttemptRef = useRef<string | null>(null)
  const { abandonInFlightRequests, completeIfActive, start } = useMonotonicAsyncRequest()

  useEffect(() => {
    if (!standalone || !lockedProjectId || activeProject?.id === lockedProjectId) {
      abandonInFlightRequests()
      lockedProjectOpenAttemptRef.current = null
      return
    }

    const lockedProject = projects.find((project) => project.id === lockedProjectId)
    if (!lockedProject || lockedProjectOpenAttemptRef.current === lockedProjectId) {
      return
    }

    lockedProjectOpenAttemptRef.current = lockedProjectId
    const generation = start()
    void onOpenProject(lockedProject).finally(() => {
      completeIfActive(generation)
    })

    return () => {
      abandonInFlightRequests()
    }
  }, [
    abandonInFlightRequests,
    activeProject?.id,
    completeIfActive,
    lockedProjectId,
    onOpenProject,
    projects,
    standalone,
    start,
  ])

  useEffect(() => {
    if (!standalone || !activeProject) {
      return
    }

    document.title = activeProject.name
  }, [activeProject, standalone])
}
