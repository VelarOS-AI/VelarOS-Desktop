import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

type PersistChatSessionWorkspacePayloadsPayload = Parameters<
  typeof rendererIpc.chat.persistChatSessionWorkspacePayloads
>[0]

/** 异步（fire-and-forget）：正常运行时 state 变化触发，不阻塞 UI。 */
export function persistChatSessionWorkspacePayloads(
  payload: PersistChatSessionWorkspacePayloadsPayload
): void {
  void rendererIpc.chat.persistChatSessionWorkspacePayloads(payload)
}

/**
 * 同步持久化：在 beforeunload 里调用，保证关窗前 workspace payloads 已落盘。
 * 使用 sendSync IPC，主进程侧注册 ipcMain.on（非 handle）来同步写文件。
 */
export function persistChatSessionWorkspacePayloadsSync(
  payload: PersistChatSessionWorkspacePayloadsPayload
): void {
  Result.unwrap(rendererIpc.chat.persistChatSessionWorkspacePayloadsSync(payload))
}
