import { useMemo, useState } from 'react'

import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import { useLatest, useMemoizedFn } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import {
  createWorkbenchProject,
  getWorkbenchSessionId,
  readWorkbenchProjects,
  saveWorkbenchProjects,
  type WorkbenchProject,
} from '@/features/workbench/models/project/workbenchProjects'
import { sortProjects } from '@/features/workbench/models/shared/workbenchUtils'
import { rendererIpc } from '@/ipc'

type OpenProjectHandler = (
  project: WorkbenchProject,
  sourceProjects?: WorkbenchProject[]
) => Promise<void>

export function useWorkbenchProjectController() {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [projects, setProjects] = useState<WorkbenchProject[]>(() => readWorkbenchProjects())
  const [activeProjectId, setActiveProjectId] = useState<Nullable<string>>(null)
  const [isPicking, setIsPicking] = useState(false)
  const projectsRef = useLatest(projects)

  const sortedProjects = useMemo(() => sortProjects(projects), [projects])
  const activeProject = (<T,>(value: T) => (isPresent(value) ? value : null))(projects.find((project) => project.id === activeProjectId))

  function persistProjects(nextProjects: WorkbenchProject[]): void {
    setProjects(nextProjects)
    saveWorkbenchProjects(nextProjects)
  }

  function markProjectOpened(
    projectId: string,
    sourceProjects: WorkbenchProject[] = projects
  ): void {
    const now = Date.now()
    persistProjects(
      sourceProjects.map((item) =>
        item.id === projectId
          ? {
              ...item,
              lastOpenedAt: now,
            }
          : item
      )
    )
  }

  async function bindProjectWorkspace(project: WorkbenchProject): Promise<void> {
    const sessionId = getWorkbenchSessionId(project.id)
    Result.unwrap(await rendererIpc.workspace.addWorkspaceRoot(sessionId, project.rootPath))
    Result.unwrap(await rendererIpc.workspace.setActiveWorkspaceRoot(sessionId, project.rootPath))
  }

  const addProject = useMemoizedFn(async (openProjectHandler: OpenProjectHandler): Promise<void> => {
    try {
      setIsPicking(true)
      const selectedPath = Result.unwrap(await rendererIpc.workspace.pickDirectory())
      if (!selectedPath) {
        return
      }

      const currentProjects = projectsRef.current

      const existing = currentProjects.find((project) => project.rootPath === selectedPath)
      if (existing) {
        await openProjectHandler(existing)
        return
      }

      const created = createWorkbenchProject(selectedPath)
      const nextProjects = [created, ...currentProjects]
      persistProjects(nextProjects)
      await openProjectHandler(created, nextProjects)
    } catch (error) {
      const appError = AppError.from(error)
      messageLatest.current.error({
        title: tLatest.current('workbench.addProjectFailed'),
        description: appError.message,
      })
    } finally {
      setIsPicking(false)
    }
  })

  function removeProject(projectId: string): void {
    persistProjects(projects.filter((project) => project.id !== projectId))
  }

  function activateProject(projectId: string): void {
    setActiveProjectId(projectId)
  }

  function clearActiveProject(): void {
    setActiveProjectId(null)
  }

  return {
    projects,
    sortedProjects,
    activeProject,
    activeProjectId,
    isPicking,
    addProject,
    removeProject,
    markProjectOpened,
    bindProjectWorkspace,
    activateProject,
    clearActiveProject,
  }
}
