import type { ChatToolRenderCapabilities } from '@velaros-ai/conversation-ui'

import { rendererIpc } from '@/ipc'

/** Electron 主应用：把 renderer IPC 表 + 全局提示绑定为工具渲染可注入能力。 */
export function createLiveChatToolRenderCapabilities(
  showNotice: ChatToolRenderCapabilities['showNotice']
): ChatToolRenderCapabilities {
  return {
    showNotice,
    readLocalAttachmentFile: (request) => rendererIpc.chat.readLocalAttachmentFile(request),
    getFileChangePreview: (sessionId, changeId, path) =>
      rendererIpc.workspace.getFileChangePreview(sessionId, changeId, path),
    openWorkspacePath: (sessionId, path) => rendererIpc.workspace.openPath(sessionId, path),
    revealWorkspacePath: (sessionId, path) => rendererIpc.workspace.revealPath(sessionId, path),
    restoreFileChange: (sessionId, changeId, path) =>
      rendererIpc.workspace.restoreFileChange(sessionId, changeId, path),
    rollbackFileChange: (sessionId, changeId, path) =>
      rendererIpc.workspace.rollbackFileChange(sessionId, changeId, path),
    terminateBackgroundTask: (sessionId, taskId, force) =>
      rendererIpc.chat.terminateBackgroundTask(sessionId, taskId, { force }),
  }
}
