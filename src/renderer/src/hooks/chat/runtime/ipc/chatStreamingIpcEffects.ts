import { rendererIpc } from '@/ipc'

export function abortChatStream(
  sessionId: string
): Promise<{ aborted: boolean; retainedInputIds?: string[] }> {
  return rendererIpc.chat.abortChat({ sessionId })
}
