export interface MemoryGraphChatExpandedState {
  userCollapsed: boolean
  hasChatActivity: boolean
  note: string
}

export function resolveMemoryGraphChatExpanded({
  userCollapsed,
  hasChatActivity,
  note,
}: MemoryGraphChatExpandedState): boolean {
  if (userCollapsed) return false
  return hasChatActivity || !note.trim().isEmpty
}
