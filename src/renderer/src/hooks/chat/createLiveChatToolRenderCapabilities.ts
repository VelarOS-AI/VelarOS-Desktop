import type { ChatToolRenderCapabilities } from '@velaros-ai/ui/conversation'

import { rendererIpc } from '@/ipc'

/** Electron 主应用：把读附件的 IPC 与全局提示绑定为消息块的可注入能力。 */
export function createLiveChatToolRenderCapabilities(
  showNotice: ChatToolRenderCapabilities['showNotice']
): ChatToolRenderCapabilities {
  return {
    showNotice,
    readLocalAttachmentFile: (request) => rendererIpc.chat.readLocalAttachmentFile(request),
  }
}
