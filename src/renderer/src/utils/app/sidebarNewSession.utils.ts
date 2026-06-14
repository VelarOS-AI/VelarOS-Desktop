import type { ChatSessionKind } from '@hooks/chat'

interface SidebarNewSessionKindInput {
  debugFeaturesEnabled: boolean
  requestedKind?: LooseOptional<ChatSessionKind>
}

export function resolveSidebarNewSessionKind({
  debugFeaturesEnabled,
  requestedKind,
}: SidebarNewSessionKindInput): ChatSessionKind {
  if (!debugFeaturesEnabled) return 'chat'

  return requestedKind ?? 'chat'
}

export function shouldShowSidebarDevSessionAction(debugFeaturesEnabled: boolean): boolean {
  return debugFeaturesEnabled
}
