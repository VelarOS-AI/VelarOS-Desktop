import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

export interface HistoryControlSessionLike {
  space?: WorkspaceSpaceKind
  checkpoints: { checkpoints: readonly unknown[] }
  branches: readonly unknown[]
  workspaceSourceRoot: unknown
}

export interface HistoryControlCapabilities {
  showControl: boolean
  showBranchTree: boolean
  showTimeline: boolean
  restoreWorkspaceFiles: boolean
}

export function canMutateSessionBranches(session: Pick<HistoryControlSessionLike, 'space'>): boolean {
  return (session.space ?? WorkspaceSpaceKind.System) === WorkspaceSpaceKind.System
}

export function resolveHistoryControlCapabilities(
  session: HistoryControlSessionLike
): HistoryControlCapabilities {
  const space = session.space ?? WorkspaceSpaceKind.System
  const hasCheckpoints = !session.checkpoints.checkpoints.isEmpty
  const branchingSupported = isPresent(session.workspaceSourceRoot)
  const hasBranches = branchingSupported && !session.branches.isEmpty
  const hasBranchAlternatives = hasBranches && session.branches.length > 1
  const showBranchTree = space === WorkspaceSpaceKind.System && hasBranches

  return {
    showControl: hasCheckpoints || (space === WorkspaceSpaceKind.System && hasBranchAlternatives),
    showBranchTree,
    showTimeline: hasCheckpoints || showBranchTree,
    restoreWorkspaceFiles: space === WorkspaceSpaceKind.Project,
  }
}

export interface HistoryCheckpointTravelOptions {
  restoreFiles?: boolean
}

export interface ResolvedHistoryCheckpointTravelOptions {
  restoreFiles: boolean
}

export function resolveHistoryCheckpointTravelOptions(
  session: Pick<HistoryControlSessionLike, 'space'>,
  options?: HistoryCheckpointTravelOptions
): ResolvedHistoryCheckpointTravelOptions {
  const space = session.space ?? WorkspaceSpaceKind.System

  switch (space) {
    case WorkspaceSpaceKind.Project:
      return { restoreFiles: true }
    case WorkspaceSpaceKind.Browser:
      return { restoreFiles: false }
    case WorkspaceSpaceKind.System:
      return { restoreFiles: !!options?.restoreFiles }
    default:
      return { restoreFiles: false }
  }
}

export interface HistoryMessageRewindContext {
  hasWorkspaceCheckpoint: boolean
}

export interface HistoryMessageRewindFileEffects {
  restoreCheckpoint: boolean
  rollbackFileChanges: boolean
}

export function resolveHistoryMessageRewindFileEffects(
  session: Pick<HistoryControlSessionLike, 'space'>,
  context: HistoryMessageRewindContext
): HistoryMessageRewindFileEffects {
  const space = session.space ?? WorkspaceSpaceKind.System

  switch (space) {
    case WorkspaceSpaceKind.Project:
      return {
        restoreCheckpoint: context.hasWorkspaceCheckpoint,
        rollbackFileChanges: !context.hasWorkspaceCheckpoint,
      }
    case WorkspaceSpaceKind.Browser:
      return {
        restoreCheckpoint: false,
        rollbackFileChanges: false,
      }
    case WorkspaceSpaceKind.System:
      return {
        restoreCheckpoint: false,
        rollbackFileChanges: true,
      }
    default:
      return {
        restoreCheckpoint: false,
        rollbackFileChanges: true,
      }
  }
}

export function shouldShowBranchControl(session: {
  space?: WorkspaceSpaceKind
  checkpoints: { checkpoints: readonly unknown[] }
  branches: readonly unknown[]
  workspaceSourceRoot: unknown
}): boolean {
  return resolveHistoryControlCapabilities(session).showControl
}

export function mapBranchTimelineLatestFirst<T, R>(
  items: readonly T[],
  mapItem: (item: T, sourceIndex: number) => R
): R[] {
  const mapped: R[] = []

  for (let sourceIndex = items.length - 1; sourceIndex >= 0; sourceIndex -= 1) {
    if (!(sourceIndex in items)) continue
    mapped.push(mapItem(items[sourceIndex] as T, sourceIndex))
  }

  return mapped
}
