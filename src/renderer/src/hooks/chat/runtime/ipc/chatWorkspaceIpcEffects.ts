import { Result } from '@shared/result'
import { rendererIpc } from '@/ipc'

export async function loadChatSessionWorkspacePayloadSnapshot(sessionId: string) {
  return Result.unwrap(await rendererIpc.loadChatSessionWorkspacePayloads(sessionId))
}

export async function rescanChatSessionProjectDiscovery(sessionId: string): Promise<void> {
  Result.unwrap(await rendererIpc.rescanProjectDiscovery(sessionId))
}
