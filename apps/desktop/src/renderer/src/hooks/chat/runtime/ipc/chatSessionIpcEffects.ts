import type { ChatSessionSearchResultGroup } from '@velaros-ai/agent/protocol'
import { Result } from '@velaros-ai/core/result'

import { rendererIpc } from '@/ipc'

export async function deletePersistedChatSession(sessionId: string): Promise<void> {
  Result.unwrap(await rendererIpc.chat.deleteSessionState(sessionId))
  Result.unwrap(await rendererIpc.chat.deleteSession(sessionId))
}

export async function terminateSessionBackgroundTasks(sessionId: string): Promise<number> {
  const result = Result.unwrap(await rendererIpc.chat.terminateSessionBackgroundTasks(sessionId))
  return result.terminatedCount
}

export async function searchChatSessions(input: {
  query: string
  kinds: Array<'chat'>
  limit?: number
}): Promise<ChatSessionSearchResultGroup[]> {
  const result = Result.unwrap(await rendererIpc.chat.searchSessions(input))
  return result.groups
}
