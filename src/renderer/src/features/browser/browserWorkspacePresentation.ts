import type { ChatSession } from '@/hooks/chat/runtime/models/chatTypes'

/**
 * 浏览器舞台由持久化的资源视图决定，不改变人员会话的执行空间。
 * 没有 URL 时仍可展示起始页，切回文件视图时卸载浏览器展示。
 */
export function shouldPresentBrowserWorkspaceStage(
  resourceView: ChatSession['resourceView']
): boolean {
  return resourceView === 'browser'
}
