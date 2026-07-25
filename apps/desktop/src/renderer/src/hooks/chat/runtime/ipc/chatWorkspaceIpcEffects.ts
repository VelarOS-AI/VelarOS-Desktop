import { Result } from '@velaros-ai/core/result'

import { rendererIpc } from '@/ipc'

export async function loadChatSessionWorkspacePayloadSnapshot(sessionId: string) {
  return Result.unwrap(await rendererIpc.chat.loadChatSessionWorkspacePayloads(sessionId))
}

export async function rescanChatSessionProjectDiscovery(sessionId: string): Promise<void> {
  Result.unwrap(await rendererIpc.workspace.rescanProjectDiscovery(sessionId))
}
