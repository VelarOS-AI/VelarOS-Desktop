import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import type { ChatSession, ChatWorkspaceContext } from '../../models/chatTypes'
import type { ChatSessionListItem } from './chatContext'

export function resolveChatSessionListItemId(
  sessionId: string,
  workspaceContextId: string
): string {
  return `${sessionId}:workspace:${workspaceContextId}`
}

function hasWorkspaceContextMessages(context: ChatWorkspaceContext): boolean {
  return !context.messages.isEmpty || (context.messagePaging?.totalCount ?? 0) > 0
}

function resolveWorkspaceContextUpdatedAt(context: ChatWorkspaceContext): number {
  if (!context.isStreaming) return context.updatedAt

  return context.runtime.lastRunStartedAt ?? context.updatedAt
}

export function toChatSessionListItems(session: ChatSession): ChatSessionListItem[] {
  return session.workspaceContexts.map((context) => ({
    id: session.id,
    itemId: resolveChatSessionListItemId(session.id, context.id),
    workspaceContextId: context.id,
    workspaceTitle: context.title,
    workspaceSpace: context.space as WorkspaceSpaceKind,
    workspaceRoot: context.rootPath,
    browserSiteUrl: context.browserSiteUrl,
    kind: session.kind,
    title: session.title,
    createdAt: context.createdAt,
    updatedAt: resolveWorkspaceContextUpdatedAt(context),
    isStreaming: context.isStreaming,
    isEmpty: !hasWorkspaceContextMessages(context),
    crewAgentRuns: session.crewAgentRuns,
  }))
}

export function areChatSessionListItemsEqual(
  left: readonly ChatSessionListItem[],
  right: readonly ChatSessionListItem[]
): boolean {
  if (left.length !== right.length) return false

  return left.every((item, index) => {
    const next = right[index]
    return (
      !!next &&
      item.id === next.id &&
      item.itemId === next.itemId &&
      item.workspaceContextId === next.workspaceContextId &&
      item.workspaceTitle === next.workspaceTitle &&
      item.workspaceSpace === next.workspaceSpace &&
      item.workspaceRoot === next.workspaceRoot &&
      item.browserSiteUrl === next.browserSiteUrl &&
      item.kind === next.kind &&
      item.title === next.title &&
      item.createdAt === next.createdAt &&
      item.updatedAt === next.updatedAt &&
      item.isStreaming === next.isStreaming &&
      item.isEmpty === next.isEmpty &&
      item.crewAgentRuns === next.crewAgentRuns
    )
  })
}
