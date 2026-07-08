import { useMemo, useRef, useState } from 'react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type { SystemOverview } from '@velaros/core/types'

import { useLatest, useMemoizedFn } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import {
  createWorkbenchProject,
  getWorkbenchSessionId,
  normalizeWorkbenchProjectList,
  normalizeWorkbenchProjectRootPath,
  readWorkbenchProjects,
  saveWorkbenchProjects,
  type WorkbenchProject,
} from '@/features/workbench/models/project/workbenchProjects'
import { sortProjects } from '@/features/workbench/models/shared/workbenchUtils'
import { persistSessionWorkspaceOverview } from '@/hooks/workspace/sessionWorkspacePersistence'
import { rendererIpc } from '@/ipc'

type OpenProjectHandler = (
  project: WorkbenchProject,
  sourceProjects?: WorkbenchProject[]
) => Promise<void>

interface WorkbenchProjectWorkspaceBindingApi {
  addWorkspaceRoot: (sessionId: string, path: string) => Promise<Result<SystemOverview>>
  setActiveWorkspaceRoot: (sessionId: string, path: string) => Promise<Result<SystemOverview>>
}

interface UseWorkbenchProjectControllerOptions {
  bootstrapActiveProjectId?: LooseOptional<string>
  bootstrapProjects?: readonly WorkbenchProject[]
  persistProjectList?: boolean
}

function resolveBootstrapActiveProjectId(
  bootstrapActiveProjectId: LooseOptional<string>,
  projects: readonly WorkbenchProject[]
): Nullable<string> {
  if (!bootstrapActiveProjectId) return null

  return projects.some((project) => project.id === bootstrapActiveProjectId)
    ? bootstrapActiveProjectId
    : null
}

function readInitialWorkbenchProjects(
  bootstrapProjects: readonly WorkbenchProject[] = []
): WorkbenchProject[] {
  return normalizeWorkbenchProjectList([...readWorkbenchProjects(), ...bootstrapProjects])
}

export async function bindWorkbenchProjectWorkspace(
  project: WorkbenchProject,
  api: WorkbenchProjectWorkspaceBindingApi = rendererIpc.workspace
): Promise<SystemOverview> {
  const sessionId = getWorkbenchSessionId(project.id)
  Result.unwrap(await api.addWorkspaceRoot(sessionId, project.rootPath))
  const overview = Result.unwrap(await api.setActiveWorkspaceRoot(sessionId, project.rootPath))
  persistSessionWorkspaceOverview(sessionId, overview)
  return overview
}

export function useWorkbenchProjectController(
  options: UseWorkbenchProjectControllerOptions = {}
) {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const initialProjectsRef = useRef<Nullable<WorkbenchProject[]>>(null)
  if (!initialProjectsRef.current) {
    initialProjectsRef.current = readInitialWorkbenchProjects(options.bootstrapProjects)
  }
  const shouldPersistProjectList = options.persistProjectList ?? true
  const [projects, setProjects] = useState<WorkbenchProject[]>(() => initialProjectsRef.current ?? [])
  const [activeProjectId, setActiveProjectId] = useState<Nullable<string>>(() =>
    resolveBootstrapActiveProjectId(
      options.bootstrapActiveProjectId,
      initialProjectsRef.current ?? []
    )
  )
  const [isPicking, setIsPicking] = useState(false)
  const [workspaceBindingVersion, setWorkspaceBindingVersion] = useState(0)
  const projectsRef = useLatest(projects)

  const sortedProjects = useMemo(() => sortProjects(projects), [projects])
  const activeProject = toNullable(projects.find((project) => project.id === activeProjectId))

  function persistProjects(nextProjects: WorkbenchProject[]): void {
    const normalizedProjects = normalizeWorkbenchProjectList(nextProjects)
    setProjects(normalizedProjects)
    if (shouldPersistProjectList) {
      saveWorkbenchProjects(normalizedProjects)
    }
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
    await bindWorkbenchProjectWorkspace(project)
    setWorkspaceBindingVersion((version) => version + 1)
  }

  const addProject = useMemoizedFn(async (openProjectHandler: OpenProjectHandler): Promise<void> => {
    try {
      setIsPicking(true)
      const selectedPath = Result.unwrap(await rendererIpc.workspace.pickDirectory())
      if (!selectedPath) return

      const currentProjects = projectsRef.current
      const selectedRootPath = normalizeWorkbenchProjectRootPath(selectedPath)

      const existing = currentProjects.find(
        (project) => normalizeWorkbenchProjectRootPath(project.rootPath) === selectedRootPath
      )
      if (existing) {
        await openProjectHandler(existing)
        return
      }

      const created = createWorkbenchProject(selectedRootPath)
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
    workspaceBindingVersion,
    addProject,
    removeProject,
    markProjectOpened,
    bindProjectWorkspace,
    activateProject,
    clearActiveProject,
  }
}
