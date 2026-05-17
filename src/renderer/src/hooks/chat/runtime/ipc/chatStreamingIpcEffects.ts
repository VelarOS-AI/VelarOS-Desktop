import { rendererIpc } from '@/ipc'

export function abortChatStream(sessionId: string): void {
  void rendererIpc.chat.abortChat(sessionId)
}
