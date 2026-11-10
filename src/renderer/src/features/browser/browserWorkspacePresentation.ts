import { isSiteBoundSpace } from '@/components/business/workspace/workspaceSpaceDescriptors'
import type { ChatSession } from '@/hooks/chat/runtime/models/chatTypes'

/**
 * 普通工作台按空间恢复原浏览器布局；人员按资源视图切换模块，不改变执行空间。
 */
export function shouldPresentBrowserWorkspaceStage(
  session: Pick<ChatSession, 'personId' | 'space' | 'resourceView'>
): boolean {
  return session.personId === null
    ? isSiteBoundSpace(session.space)
    : session.resourceView === 'browser'
}
