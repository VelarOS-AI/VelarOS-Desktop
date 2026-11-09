import type { ChatAttachmentMeta } from '@velaros/ipc/protocol'

import type { BrowserScreenshotArtifact } from '@velaros-ai/capabilities/browser/contracts'

function getBrowserScreenshotFileName(screenshot: BrowserScreenshotArtifact): string {
  const relativeName = screenshot.relativePath.split(/[\\/]/u).at(-1)?.trim()
  if (relativeName) return relativeName

  const absoluteName = screenshot.path.split(/[\\/]/u).at(-1)?.trim()
  return absoluteName || `browser-screenshot-${screenshot.capturedAt}.png`
}

/** 把浏览器截图制品投影成聊天附件读取请求；文件字节仍走既有本地附件 IPC。 */
export function buildBrowserScreenshotComposerAttachment(
  screenshot: BrowserScreenshotArtifact
): ChatAttachmentMeta {
  return {
    id: `browser-screenshot:${screenshot.capturedAt}:${screenshot.relativePath}`,
    kind: 'image',
    name: getBrowserScreenshotFileName(screenshot),
    mediaType: 'image/png',
    path: screenshot.path,
    size: screenshot.bytes,
  }
}

interface AttachBrowserScreenshotToCurrentComposerInput {
  targetSessionId: string
  screenshot: BrowserScreenshotArtifact
  getActiveSessionId: () => string
  readAttachmentFile: (
    sessionId: string,
    attachment: ChatAttachmentMeta
  ) => Promise<Nullable<{ file: File }>>
  attachFiles: (files: Iterable<File>) => boolean
}

/**
 * 截图读盘前后都核对当前会话，避免切换会话时把旧页面截图加入新会话草稿。
 * 返回 false 表示截图仍已保存，但当前输入框没有接收它。
 */
export async function attachBrowserScreenshotToCurrentComposer({
  targetSessionId,
  screenshot,
  getActiveSessionId,
  readAttachmentFile,
  attachFiles,
}: AttachBrowserScreenshotToCurrentComposerInput): Promise<boolean> {
  if (getActiveSessionId() !== targetSessionId) return false

  const restored = await readAttachmentFile(
    targetSessionId,
    buildBrowserScreenshotComposerAttachment(screenshot)
  )
  if (!restored || getActiveSessionId() !== targetSessionId) return false

  return attachFiles([restored.file])
}
