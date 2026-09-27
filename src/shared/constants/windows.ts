import { AppError } from '@velaros-ai/core/error'

export const LinkedChatPopoutWindowFrameNamePrefix = 'velaros-linked-chat-popout:'

const LinkedChatSurfaceIdPattern = /^[a-z0-9][a-z0-9.-]{0,63}$/u

export function createLinkedChatPopoutWindowFrameName(surfaceId: string): string {
  const normalizedSurfaceId = surfaceId.trim().toLowerCase()
  if (!LinkedChatSurfaceIdPattern.test(normalizedSurfaceId)) {
    throw new AppError('VALIDATION', `Invalid linked chat surface id: ${surfaceId}`)
  }
  return `${LinkedChatPopoutWindowFrameNamePrefix}${normalizedSurfaceId}`
}

export function isLinkedChatPopoutWindowFrameName(frameName: string): boolean {
  if (!frameName.startsWith(LinkedChatPopoutWindowFrameNamePrefix)) return false
  return LinkedChatSurfaceIdPattern.test(
    frameName.slice(LinkedChatPopoutWindowFrameNamePrefix.length)
  )
}

/** 浏览器工作区保留既有窗口身份；其他舞台使用受限的 linked-chat 命名空间。 */
export const BrowserChatPopoutWindowFrameName = 'velaros-browser-chat-popout'
export const ChatCommandConsoleWindowFrameName = 'velaros-chat-command-console'
/** 浏览器工作区的「已保存内容」「网页脚本」各占一个独立窗口；内容仍是主窗口 renderer 用 portal 写进去的。 */
export const BrowserArtifactsWindowFrameName = 'velaros-browser-artifacts'
export const BrowserUserScriptsWindowFrameName = 'velaros-browser-user-scripts'
