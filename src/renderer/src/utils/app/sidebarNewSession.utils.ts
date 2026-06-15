import type { ChatSessionKind } from '@hooks/chat'

interface SidebarNewSessionKindInput {
  requestedKind?: LooseOptional<ChatSessionKind>
}

export function resolveSidebarNewSessionKind({
  requestedKind,
}: SidebarNewSessionKindInput): ChatSessionKind {
  return requestedKind ?? 'chat'
}
