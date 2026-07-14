import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

export interface HistoryMessageRewindContext {
  hasWorkspaceCheckpoint: boolean
}

export interface HistoryMessageRewindOptions {
  restoreFiles?: boolean
}

export interface HistoryMessageRewindFileEffects {
  restoreCheckpoint: boolean
  rollbackFileChanges: boolean
}

export function resolveHistoryMessageRewindFileEffects(
  session: { space?: WorkspaceSpaceKind },
  context: HistoryMessageRewindContext,
  options?: HistoryMessageRewindOptions
): HistoryMessageRewindFileEffects {
  const space = session.space ?? WorkspaceSpaceKind.System

  if (space !== WorkspaceSpaceKind.Project || !options?.restoreFiles) {
    return {
      restoreCheckpoint: false,
      rollbackFileChanges: false,
    }
  }

  return {
    restoreCheckpoint: context.hasWorkspaceCheckpoint,
    rollbackFileChanges: !context.hasWorkspaceCheckpoint,
  }
}
