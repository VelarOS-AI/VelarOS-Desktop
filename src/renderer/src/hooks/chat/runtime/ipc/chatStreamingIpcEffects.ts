import { runInDebugChatRequestScope } from '@hooks/debug/debugChatRequestScope'
import { rendererIpc } from '@/ipc'

export function abortChatStream(sessionId: string): Promise<{ aborted: boolean; retainedInputIds?: string[] }> {
  return runInDebugChatRequestScope(sessionId, () => rendererIpc.chat.abortChat({ sessionId }))
}
