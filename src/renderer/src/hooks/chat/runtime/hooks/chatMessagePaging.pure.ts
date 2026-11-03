import type { ChatSession } from '../models/chatTypes'

export function applyOlderMessagesToSession(
  session: ChatSession,
  input: {
    olderMessages: ChatSession['messages']
    loadedFromIndex: number
    hasMore: boolean
    branchId: string
    beforeIndex: number
  }
): ChatSession {
  if (
    session.activeBranchId !== input.branchId ||
    session.messagePaging?.loadedFromIndex !== input.beforeIndex
  )
    return session
  if (input.loadedFromIndex < 0 || input.loadedFromIndex >= input.beforeIndex) return session
  const seen = new Set(session.messages.map((message) => message.id))
  const olderMessages = input.olderMessages.filter((message) => {
    if (seen.has(message.id)) return false
    seen.add(message.id)
    return true
  })
  const nextMessages = [...olderMessages, ...session.messages]
  return {
    ...session,
    messages: nextMessages,
    messagePaging:
      input.loadedFromIndex === 0 && !input.hasMore
        ? null
        : {
            loadedFromIndex: input.loadedFromIndex,
            totalCount: session.messagePaging?.totalCount ?? nextMessages.length,
          },
  }
}
