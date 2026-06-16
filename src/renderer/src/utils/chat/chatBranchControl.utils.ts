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

export interface HistoryTurnTitleTextBlockLike {
  type: string
  text?: string
}

export interface HistoryTurnTitleMessageLike {
  role: string
  blocks?: readonly HistoryTurnTitleTextBlockLike[]
  attachments?: ReadonlyArray<{ name?: string }>
}

export interface HistoryTurnTitleCheckpointLike {
  id: string
  messageCount: number
}

export interface HistoryTurnTitleTimelineLike {
  checkpoints: readonly HistoryTurnTitleCheckpointLike[]
  activeCheckpointId: Nullable<string>
}

export function canMutateSessionBranches(
  session: Pick<HistoryControlSessionLike, 'space'>
): boolean {
  return isPresent(session)
}

export function resolveHistoryControlCapabilities(
  session: HistoryControlSessionLike
): HistoryControlCapabilities {
  const hasCheckpoints = !session.checkpoints.checkpoints.isEmpty
  const hasBranches = !session.branches.isEmpty
  const showBranchTree = hasBranches

  return {
    showControl: hasCheckpoints || showBranchTree,
    showBranchTree,
    showTimeline: hasCheckpoints || showBranchTree,
    restoreWorkspaceFiles: false,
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
      return { restoreFiles: !!options?.restoreFiles }
    case WorkspaceSpaceKind.Browser:
      return { restoreFiles: false }
    case WorkspaceSpaceKind.System:
      return { restoreFiles: !!options?.restoreFiles }
    default:
      return { restoreFiles: false }
  }
}

function normalizeHistoryTurnTitleText(text: LooseOptional<string>): string {
  return (text ?? '').replace(/\s+/g, ' ').trim()
}

function getHistoryUserMessageTitle(message: LooseOptional<HistoryTurnTitleMessageLike>): string {
  if (message?.role !== 'user') return ''

  const text = normalizeHistoryTurnTitleText(
    (message.blocks ?? [])
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join(' ')
  )
  if (!text.isBlank) return text

  return normalizeHistoryTurnTitleText(
    (message.attachments ?? [])
      .map((attachment) => attachment.name ?? '')
      .find((name) => !normalizeHistoryTurnTitleText(name).isBlank)
  )
}

export function resolveHistoryTurnUserTitle(input: {
  messages: readonly HistoryTurnTitleMessageLike[]
  timeline: HistoryTurnTitleTimelineLike
}): string {
  if (isPresent(input.timeline.activeCheckpointId)) {
    const checkpoint = input.timeline.checkpoints.find(
      (item) => item.id === input.timeline.activeCheckpointId
    )
    if (checkpoint) {
      const checkpointTitle = getHistoryUserMessageTitle(input.messages[checkpoint.messageCount])
      if (!checkpointTitle.isBlank) return checkpointTitle
    }
  }

  for (let index = input.messages.length - 1; index >= 0; index -= 1) {
    const title = getHistoryUserMessageTitle(input.messages[index])
    if (!title.isBlank) return title
  }

  return ''
}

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
  session: Pick<HistoryControlSessionLike, 'space'>,
  context: HistoryMessageRewindContext,
  options?: HistoryMessageRewindOptions
): HistoryMessageRewindFileEffects {
  const space = session.space ?? WorkspaceSpaceKind.System

  switch (space) {
    case WorkspaceSpaceKind.Project:
      if (!options?.restoreFiles)
        return {
          restoreCheckpoint: false,
          rollbackFileChanges: false,
        }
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
        rollbackFileChanges: false,
      }
    default:
      return {
        restoreCheckpoint: false,
        rollbackFileChanges: false,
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
