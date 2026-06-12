import { useEffect, useRef } from 'react'

import { useLatest, useMonotonicAsyncRequest } from '@hooks/generic'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'

interface UseWorkbenchStandaloneProjectSyncOptions {
  activeProject: Nullable<WorkbenchProject>
  lockedProjectId: Nullable<string>
  projects: WorkbenchProject[]
  standalone: boolean
  updateDocumentTitle?: boolean
  onOpenProject: (project: WorkbenchProject) => Promise<any>
}

export function useWorkbenchStandaloneProjectSync({
  activeProject,
  lockedProjectId,
  projects,
  standalone,
  updateDocumentTitle = true,
  onOpenProject,
}: UseWorkbenchStandaloneProjectSyncOptions): void {
  const lockedProjectOpenAttemptRef = useRef<string>(null)
  const projectsRef = useLatest(projects)
  const onOpenProjectRef = useLatest(onOpenProject)
  const { abandonInFlightRequests, completeIfActive, start } = useMonotonicAsyncRequest()

  useEffect(() => {
    if (standalone && lockedProjectId) return

    abandonInFlightRequests()
    lockedProjectOpenAttemptRef.current = null
  }, [abandonInFlightRequests, lockedProjectId, standalone])

  useEffect(() => {
    if (!standalone || !lockedProjectId) return

    const lockedProject = projectsRef.current.find((project) => project.id === lockedProjectId)
    if (!lockedProject || lockedProjectOpenAttemptRef.current === lockedProjectId) return

    lockedProjectOpenAttemptRef.current = lockedProjectId
    const generation = start()
    void onOpenProjectRef.current(lockedProject).finally(() => {
      completeIfActive(generation)
    })
  }, [completeIfActive, lockedProjectId, standalone, start])

  useEffect(() => {
    if (!standalone || !updateDocumentTitle || !activeProject) return

    document.title = activeProject.name
  }, [activeProject, standalone, updateDocumentTitle])
}
