import type { ChatSessionSearchRequest, ChatSessionSearchResultGroup } from '@velaros/ipc'

import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

export async function deletePersistedChatSession(sessionId: string): Promise<void> {
  Result.unwrap(await rendererIpc.chat.deleteSessionState(sessionId))
  Result.unwrap(await rendererIpc.chat.deleteSession(sessionId))
}

export async function terminateSessionBackgroundTasks(sessionId: string): Promise<number> {
  const result = Result.unwrap(await rendererIpc.chat.terminateSessionBackgroundTasks(sessionId))
  return result.terminatedCount
}

export async function searchChatSessions(
  input: ChatSessionSearchRequest
): Promise<ChatSessionSearchResultGroup[]> {
  const result = Result.unwrap(await rendererIpc.chat.searchSessions(input))
  return result.groups
}

export async function resolveSessionStoragePath(sessionId: string): Promise<string> {
  return Result.unwrap(await rendererIpc.chat.getSessionStoragePath(sessionId)).path
}
