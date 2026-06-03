import type { ChatMessagePaging, ChatSession } from '../../runtime/models/chatTypes'

function timelineHasPersistableMessages(
  messages: readonly unknown[],
  messagePaging: LooseOptional<ChatMessagePaging>
): boolean {
  return messages.length > 0 || (messagePaging?.totalCount ?? 0) > 0
}

export function sessionHasPersistableConversation(session: ChatSession): boolean {
  if (timelineHasPersistableMessages(session.messages, session.messagePaging)) {
    return true
  }

  if (
    session.headSnapshot &&
    timelineHasPersistableMessages(
      session.headSnapshot.messages,
      session.headSnapshot.messagePaging
    )
  ) {
    return true
  }

  return session.branches.some((branch) => {
    const state = branch.state
    if (!state) {
      return false
    }
    if (timelineHasPersistableMessages(state.messages, state.messagePaging)) {
      return true
    }
    return !!state.headSnapshot &&
      timelineHasPersistableMessages(
        state.headSnapshot.messages,
        state.headSnapshot.messagePaging
      )
  })
}

export function shouldPersistChatSessionToDisk(session: ChatSession): boolean {
  return sessionHasPersistableConversation(session)
}

export function getPersistableChatSessionsForDisk(
  sessions: readonly ChatSession[]
): ChatSession[] {
  return sessions.filter(shouldPersistChatSessionToDisk)
}

export function chooseRestoredChatSessionsForStartup(
  sessions: readonly ChatSession[]
): ChatSession[] {
  const persistableSessions = getPersistableChatSessionsForDisk(sessions)
  return persistableSessions.length > 0 ? persistableSessions : [...sessions]
}
