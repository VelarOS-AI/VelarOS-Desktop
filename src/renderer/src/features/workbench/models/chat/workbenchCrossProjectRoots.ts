import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import { normalizeWorkbenchProjectRootPath } from '@/features/workbench/models/project/workbenchProjects'

function resolveWorkbenchCrossProjectRoots(
  activeProjectRoot: string,
  projects: readonly WorkbenchProject[]
): string[] {
  const roots = [
    normalizeWorkbenchProjectRootPath(activeProjectRoot),
    ...projects.map((project) => normalizeWorkbenchProjectRootPath(project.rootPath)),
  ]

  return roots.filter(
    (rootPath, index) => !!rootPath && roots.indexOf(rootPath) === index
  )
}

export { resolveWorkbenchCrossProjectRoots }
