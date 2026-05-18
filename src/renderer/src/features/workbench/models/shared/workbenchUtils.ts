import type { WorkbenchDirectoryEntry } from '@shared/types'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'

export const ROOT_PATH = '.'

/** Synthetic project root row in the file tree (`path` is always {@link ROOT_PATH}). */
export function isWorkbenchTreeRoot(entry: Pick<WorkbenchDirectoryEntry, 'path'>): boolean {
  return entry.path === ROOT_PATH
}

export function sortProjects(projects: WorkbenchProject[]): WorkbenchProject[] {
  return [...projects].sort((a, b) => {
    if (a.pinned !== b.pinned) {
      return a.pinned ? -1 : 1
    }

    return (b.lastOpenedAt ?? b.createdAt) - (a.lastOpenedAt ?? a.createdAt)
  })
}

export function fileLanguage(path: Nullable<string>): string {
  if (!path) {
    return ''
  }

  const extension = path.split('.').at(-1)?.toLowerCase()
  switch (extension) {
    case 'ts':
    case 'tsx':
      return 'TypeScript'
    case 'js':
    case 'jsx':
      return 'JavaScript'
    case 'json':
      return 'JSON'
    case 'css':
      return 'CSS'
    case 'md':
    case 'mdx':
      return 'Markdown'
    default:
      return extension ? extension.toUpperCase() : 'Text'
  }
}

export function findEntryByPath(
  childrenByPath: Map<string, WorkbenchDirectoryEntry[]>,
  path: Nullable<string>
): Nullable<WorkbenchDirectoryEntry> {
  if (!path) {
    return null
  }

  for (const entries of childrenByPath.values()) {
    const entry = entries.find((candidate) => candidate.path === path)
    if (entry) {
      return entry
    }
  }

  return null
}

export function getParentPath(path: string): string {
  if (path === ROOT_PATH) {
    return ROOT_PATH
  }

  const segments = path.split('/').filter((value) => !!value)
  segments.pop()
  return !segments.isEmpty ? segments.join('/') : ROOT_PATH
}

export function isSameOrChildPath(path: string, parentPath: string): boolean {
  return path === parentPath || path.startsWith(`${parentPath}/`)
}
