import {
  WorkspaceSpaceKind,
  type WorkspaceSpaceKind as WorkspaceSpaceKindValue,
} from '@velaros/core/constants/workspaceSpaces'

export interface WorkspaceSessionRenameTarget {
  space: WorkspaceSpaceKindValue
}

export function isWorkspaceSessionRenameAllowed(
  target: WorkspaceSessionRenameTarget
): boolean {
  return target.space === WorkspaceSpaceKind.System
}
