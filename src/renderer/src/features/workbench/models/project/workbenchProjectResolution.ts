import {
  createWorkbenchProject,
  type WorkbenchProject,
} from '@/features/workbench/models/project/workbenchProjects'

export interface WorkbenchProjectResolution {
  project: WorkbenchProject
  projects: WorkbenchProject[]
  created: boolean
}

function normalizeWorkbenchProjectRoot(rootPath: string): string {
  return rootPath.replace(/[\\/]+$/g, '')
}

function markWorkbenchProjectOpened(
  project: WorkbenchProject,
  openedAt: number
): WorkbenchProject {
  return {
    ...project,
    lastOpenedAt: openedAt,
  }
}

export function resolveWorkbenchProjectForRootPath(
  rootPath: string,
  projects: WorkbenchProject[],
  openedAt = Date.now()
): WorkbenchProjectResolution {
  const normalizedRootPath = normalizeWorkbenchProjectRoot(rootPath)
  const existing = projects.find(
    (project) => normalizeWorkbenchProjectRoot(project.rootPath) === normalizedRootPath
  )

  if (existing) {
    const project = markWorkbenchProjectOpened(existing, openedAt)
    return {
      project,
      projects: projects.map((item) => (item.id === project.id ? project : item)),
      created: false,
    }
  }

  const project = markWorkbenchProjectOpened(
    createWorkbenchProject(normalizedRootPath, openedAt),
    openedAt
  )

  return {
    project,
    projects: [project, ...projects],
    created: true,
  }
}
