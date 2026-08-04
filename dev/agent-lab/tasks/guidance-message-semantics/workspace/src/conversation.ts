export interface ConversationMessage {
  readonly id: string
  readonly role: 'user' | 'assistant'
  readonly text: string
  readonly guided?: boolean
}

export interface ProjectedEntry {
  readonly id: string
  readonly semantic: 'user' | 'assistant'
  readonly visual: 'user-bubble' | 'assistant-message'
  readonly turnId: string
  readonly startsTurn: boolean
  readonly collapsible: boolean
  readonly collapsed: boolean
}

export function projectConversation(messages: readonly ConversationMessage[]): readonly ProjectedEntry[] {
  let turnId = 'orphan'
  return messages.map((message) => {
    const startsTurn = message.role === 'user'
    if (startsTurn) turnId = message.id
    return {
      id: message.id,
      semantic: message.role,
      visual: message.role === 'user' ? 'user-bubble' : 'assistant-message',
      turnId,
      startsTurn,
      collapsible: message.role === 'assistant',
      collapsed: false,
    }
  })
}

export function collapseEntry(
  entries: readonly ProjectedEntry[],
  id: string
): readonly ProjectedEntry[] {
  const index = entries.findIndex((entry) => entry.id === id)
  return entries.map((entry, entryIndex) => ({
    ...entry,
    collapsed: entryIndex <= index,
  }))
}
