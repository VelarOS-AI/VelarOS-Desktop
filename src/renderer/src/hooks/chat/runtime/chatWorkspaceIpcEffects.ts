import { Result } from '@shared/result'

export async function loadChatSessionWorkspacePayloadSnapshot(sessionId: string) {
  return Result.unwrap(await window.api.loadChatSessionWorkspacePayloads(sessionId))
}

export async function rescanChatSessionProjectDiscovery(sessionId: string): Promise<void> {
  Result.unwrap(await window.api.rescanProjectDiscovery(sessionId))
}
