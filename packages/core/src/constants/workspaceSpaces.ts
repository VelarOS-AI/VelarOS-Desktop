export const WorkspaceRootSource = {
  Project: 'project',
} as const

export type WorkspaceRootSource = typeof WorkspaceRootSource[keyof typeof WorkspaceRootSource]

export const WorkspaceSpaceKind = {
  Project: 'project',
  Browser: 'browser',
  System: 'system',
} as const

export type WorkspaceSpaceKind = typeof WorkspaceSpaceKind[keyof typeof WorkspaceSpaceKind]

export function isProjectWorkspaceRootSource(
  source: unknown
): source is typeof WorkspaceRootSource.Project {
  return source === WorkspaceRootSource.Project
}
