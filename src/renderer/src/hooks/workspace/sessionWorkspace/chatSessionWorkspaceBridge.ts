/**
 * 聊天侧「工作区」编排：把大 payload 恢复、主进程 roots 对齐、项目发现重扫
 * 收敛到少数入口，避免 useChat / sendMessage 各自拼一套顺序。
 */
import { rescanChatSessionProjectDiscovery } from '@/hooks/chat/runtime/ipc/chatWorkspaceIpcEffects'
import { ensureSessionWorkspaceHydrated } from './hydration'
import { hasPersistedSessionWorkspace } from './persistedWorkspace'

export interface ChatOutboundWorkspaceDeps {
  ensureWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
}

/**
 * 用户即将发出一条普通消息前：先恢复卸到 workspace 的 payload，再按需把 localStorage 工作区推回主进程。
 */
export async function prepareWorkspaceForOutboundMessage(
  sessionId: string,
  deps: ChatOutboundWorkspaceDeps
): Promise<void> {
  await deps.ensureWorkspacePayloadsHydrated(sessionId)
  if (hasPersistedSessionWorkspace(sessionId)) {
    await ensureSessionWorkspaceHydrated(sessionId)
  }
}

export interface ActiveChatSessionWorkspaceSyncInput extends ChatOutboundWorkspaceDeps {
  /** 从其它会话切到当前会话时为 true；仅 workspaceVersion 变化时为 false。 */
  shouldRescanProjectDiscovery: boolean
  /** 与发起本次同步时捕获的 token 一致则仍算「当前」；用于丢弃被更快一次 effect 覆盖的异步结果。 */
  isSyncTokenCurrent: () => boolean
}

/**
 * 当前聊天会话成为 active 时：payload → 主进程工作区 hydration →（可选）项目发现重扫。
 * 吞掉错误，与 useChat 内联 effect 行为一致，避免未处理 rejection。
 */
export async function syncWorkspaceForActiveChatSession(
  sessionId: string,
  input: ActiveChatSessionWorkspaceSyncInput
): Promise<void> {
  try {
    await input.ensureWorkspacePayloadsHydrated(sessionId)
    await ensureSessionWorkspaceHydrated(sessionId)

    if (!input.shouldRescanProjectDiscovery || !input.isSyncTokenCurrent()) {
      return
    }

    await rescanChatSessionProjectDiscovery(sessionId)
  } catch {
    // 与 useChat 原实现一致：工作区同步失败不冒泡
  }
}
