import type { WorkspaceCheckpointSnapshot } from '@velaros-ai/core/types'

import type {
  ChatMessageWorkspaceCheckpointDiff,
  ChatSession,
  ConversationCheckpoint,
} from '@hooks/chat/runtime/models/chatTypes'

export interface WorkspaceCheckpointDiffTarget {
  messageId: string
  before: WorkspaceCheckpointSnapshot
}

function findCheckpointForMessageBoundary(
  session: ChatSession,
  messageBoundary: number
): Nullable<ConversationCheckpoint> {
  for (let index = session.checkpoints.checkpoints.length - 1; index >= 0; index -= 1) {
    const checkpoint = session.checkpoints.checkpoints[index]
    if (checkpoint?.messageCount === messageBoundary) return checkpoint
  }

  return null
}

export function resolveWorkspaceCheckpointDiffTarget(
  session: ChatSession
): Nullable<WorkspaceCheckpointDiffTarget> {
  for (let markerIndex = session.messageRunMarkers.length - 1; markerIndex >= 0; markerIndex -= 1) {
    const marker = session.messageRunMarkers[markerIndex]
    if (!marker || marker.status !== 'completed' || marker.workspaceCheckpointDiff) continue

    const messageIndex = session.messages.findIndex((message) => message.id === marker.messageId)
    if (messageIndex < 0) continue

    const checkpoint = findCheckpointForMessageBoundary(session, messageIndex + 1)
    if (!checkpoint) continue

    return {
      messageId: marker.messageId,
      before: checkpoint.workspaceSnapshot,
    }
  }

  return null
}

export function applyWorkspaceCheckpointDiffToRunMarker(
  session: ChatSession,
  messageId: string,
  diff: ChatMessageWorkspaceCheckpointDiff
): ChatSession {
  const markerIndex = session.messageRunMarkers.findIndex((marker) => marker.messageId === messageId)
  if (markerIndex < 0) return session

  const marker = session.messageRunMarkers[markerIndex]
  if (!marker || marker.workspaceCheckpointDiff) return session

  return {
    ...session,
    updatedAt: Date.now(),
    messageRunMarkers: session.messageRunMarkers.map((entry, index) =>
      index === markerIndex
        ? {
            ...entry,
            workspaceCheckpointDiff: diff,
          }
        : entry
    ),
  }
}
