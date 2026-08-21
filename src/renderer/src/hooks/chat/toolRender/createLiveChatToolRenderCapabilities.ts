import type { ChatToolRenderCapabilities } from '@velaros-ai/ui/conversation'

import { rendererIpc } from '@/ipc'

/** Electron 主应用：把 renderer IPC 表 + 全局提示绑定为工具渲染可注入能力。 */
export function createLiveChatToolRenderCapabilities(
  showNotice: ChatToolRenderCapabilities['showNotice']
): ChatToolRenderCapabilities {
  return {
    showNotice,
    readLocalAttachmentFile: (request) => rendererIpc.chat.readLocalAttachmentFile(request),
    getFileChangePreview: (sessionId, changeId, path) =>
      rendererIpc.project.getFileChangePreview(sessionId, changeId, path),
    openProjectPath: (sessionId, path) => rendererIpc.system.openPath(sessionId, path),
    revealProjectPath: (sessionId, path) => rendererIpc.system.revealPath(sessionId, path),
    restoreFileChange: (sessionId, changeId, path) =>
      rendererIpc.project.restoreFileChange(sessionId, changeId, path),
    rollbackFileChange: (sessionId, changeId, path) =>
      rendererIpc.project.rollbackFileChange(sessionId, changeId, path),
    terminateBackgroundTask: (sessionId, taskId, force) =>
      rendererIpc.chat.terminateBackgroundTask(sessionId, taskId, { force }),
  }
}
