import { useEffect, useRef } from 'react'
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

  useEffect(() => {
    if (!standalone || !lockedProjectId || activeProject?.id === lockedProjectId) {
      return
    }

    const lockedProject = projects.find((project) => project.id === lockedProjectId)
    if (!lockedProject || lockedProjectOpenAttemptRef.current === lockedProjectId) {
      return
    }

    lockedProjectOpenAttemptRef.current = lockedProjectId
    void onOpenProject(lockedProject)
  }, [activeProject?.id, lockedProjectId, onOpenProject, projects, standalone])

  useEffect(() => {
    if (!standalone || !activeProject) {
      return
    }

    document.title = activeProject.name
  }, [activeProject, standalone])
}
