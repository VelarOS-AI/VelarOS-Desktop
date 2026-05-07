import { Result } from '@shared/result'

export async function deletePersistedChatSession(sessionId: string): Promise<void> {
  Result.unwrap(await window.api.deleteSession(sessionId))
}
