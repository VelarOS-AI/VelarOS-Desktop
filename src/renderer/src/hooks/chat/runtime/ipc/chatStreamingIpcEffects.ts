import { runInDebugChatRequestScope } from '@hooks/debug/debugChatRequestScope'
import { rendererIpc } from '@/ipc'

export function abortChatStream(
  sessionId: string,
  workspaceContextId?: LooseOptional<string>
): void {
  void runInDebugChatRequestScope(sessionId, () =>
    rendererIpc.chat.abortChat({ sessionId, workspaceContextId })
  )
}
