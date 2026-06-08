import type { ChatSessionSearchResultGroup } from '@velaros/core/types'

import { Result } from '@velaros/core/result'
import { rendererIpc } from '@/ipc'

export async function deletePersistedChatSession(sessionId: string): Promise<void> {
  Result.unwrap(await rendererIpc.chat.deleteSession(sessionId))
}

export async function terminateSessionBackgroundTasks(sessionId: string): Promise<number> {
  const result = Result.unwrap(await rendererIpc.chat.terminateSessionBackgroundTasks(sessionId))
  return result.terminatedCount
}

export async function searchChatSessions(input: {
  query: string
  kinds: Array<'chat' | 'dev'>
  limit: number
}): Promise<ChatSessionSearchResultGroup[]> {
  const result = Result.unwrap(await rendererIpc.chat.searchSessions(input))
  return result.groups
}

/** 用户发第一条消息时后台异步调用，确保 session 主线分支和 worktree 已就绪。不抛错误。 */
export function triggerInitSessionBranch(workspaceRoot: string, sessionId: string): void {
  void rendererIpc.devWorkbench.initSessionBranch({ workspaceRoot, sessionId }).catch(() => {
    // 后台初始化失败不影响当前消息流，静默失败。
  })
}

/** 查询 session worktree 状态：是否存在、是否已合并到主分支。 */
export async function getWorktreeStatus(
  workspaceRoot: string,
  sessionId: string
): Promise<{ exists: boolean; merged: boolean }> {
  return Result.unwrap(await rendererIpc.devWorkbench.getWorktreeStatus({ workspaceRoot, sessionId }))
}

/** 删除 session worktree。force=true 时跳过未合并检查直接强制删除。 */
export async function deleteSessionWorktree(
  workspaceRoot: string,
  sessionId: string,
  force: boolean
): Promise<void> {
  Result.unwrap(await rendererIpc.devWorkbench.deleteWorktree({ workspaceRoot, sessionId, force }))
}
