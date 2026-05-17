import { Result } from '@shared/result'
import { rendererIpc } from '@/ipc'

export async function deletePersistedChatSession(sessionId: string): Promise<void> {
  Result.unwrap(await rendererIpc.chat.deleteSession(sessionId))
}

/** 用户发第一条消息时后台异步调用，确保 session 主线分支和 worktree 已就绪。不抛错误。 */
export function triggerInitSessionBranch(workspaceRoot: string, sessionId: string): void {
  void rendererIpc.selfIteration.initSessionBranch({ workspaceRoot, sessionId }).catch(() => {
    // 后台初始化失败不影响当前消息流，静默失败。
  })
}

/** 查询 session worktree 状态：是否存在、是否已合并到主分支。 */
export async function getWorktreeStatus(
  workspaceRoot: string,
  sessionId: string
): Promise<{ exists: boolean; merged: boolean }> {
  return Result.unwrap(await rendererIpc.selfIteration.getWorktreeStatus({ workspaceRoot, sessionId }))
}

/** 删除 session worktree。force=true 时跳过未合并检查直接强制删除。 */
export async function deleteSessionWorktree(
  workspaceRoot: string,
  sessionId: string,
  force: boolean
): Promise<void> {
  Result.unwrap(await rendererIpc.selfIteration.deleteWorktree({ workspaceRoot, sessionId, force }))
}
