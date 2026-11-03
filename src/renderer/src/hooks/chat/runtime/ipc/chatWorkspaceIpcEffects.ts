import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

export async function loadChatSessionPayloadSnapshot(sessionId: string) {
  return Result.unwrap(await rendererIpc.chat.loadChatSessionWorkspacePayloads(sessionId))
}
