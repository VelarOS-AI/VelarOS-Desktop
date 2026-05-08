import { useMemo, useState } from 'react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import { sortProjects } from '@/features/workbench/models/shared/workbenchUtils'
import {
  createWorkbenchProject,
  getWorkbenchSessionId,
  readWorkbenchProjects,
  saveWorkbenchProjects,
  type WorkbenchProject,
} from '@/features/workbench/models/project/workbenchProjects'

type OpenProjectHandler = (
  project: WorkbenchProject,
  sourceProjects?: WorkbenchProject[]
) => Promise<void>

export function useWorkbenchProjectController() {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const [projects, setProjects] = useState<WorkbenchProject[]>(() => readWorkbenchProjects())
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null)
  const [isPicking, setIsPicking] = useState(false)

  const sortedProjects = useMemo(() => sortProjects(projects), [projects])
  const activeProject = projects.find((project) => project.id === activeProjectId) ?? null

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
    Result.unwrap(await window.api.addWorkspaceRoot(sessionId, project.rootPath))
    Result.unwrap(await window.api.setActiveWorkspaceRoot(sessionId, project.rootPath))
  }

  async function addProject(openProject: OpenProjectHandler): Promise<void> {
    try {
      setIsPicking(true)
      const selectedPath = Result.unwrap(await window.api.pickDirectory())
      if (!selectedPath) {
        return
      }

      const existing = projects.find((project) => project.rootPath === selectedPath)
      if (existing) {
        await openProject(existing)
        return
      }

      const project = createWorkbenchProject(selectedPath)
      const nextProjects = [project, ...projects]
      persistProjects(nextProjects)
      await openProject(project, nextProjects)
    } catch (error) {
      const appError = AppError.from(error)
      message.error({
        title: t('workbench.addProjectFailed'),
        description: appError.message,
      })
    } finally {
      setIsPicking(false)
    }
  }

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
