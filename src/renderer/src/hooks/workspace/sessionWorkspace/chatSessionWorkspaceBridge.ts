/**
 * 聊天侧「工作区」编排：把大 payload 恢复、主进程 roots 对齐、发送前项目发现预热
 * 收敛到少数入口，避免 useChat / sendMessage 各自拼一套顺序。
 */
import type { SystemOverview } from '@shared/types'
import { rescanChatSessionProjectDiscovery } from '@hooks/chat/runtime/ipc/chatWorkspaceIpcEffects'

import { ensureSessionWorkspaceHydratedWithIpc } from './hydrationIpc'
import { hasPersistedSessionWorkspace } from './persistedWorkspace'

const log = Log.tag('chat-session-workspace-bridge')

export interface ChatOutboundWorkspaceDeps {
  ensureWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
}

const projectDiscoveryPreheatKeys = new Map<string, string>()

function buildProjectDiscoveryPreheatKey(overview: SystemOverview): Nullable<string> {
  const userRoots = overview.workspaceRoots
    .filter((root) => root.source === 'user' && root.exists)
    .map((root) => root.path)
    .sort((left, right) => left.localeCompare(right, 'en'))

  if (userRoots.isEmpty) {
    return null
  }

  return JSON.stringify({
    activeRoot: overview.activeWorkspaceRoot,
    userRoots,
  })
}

async function preheatProjectDiscoveryForOutboundMessage(
  sessionId: string,
  overview: SystemOverview
): Promise<void> {
  const preheatKey = buildProjectDiscoveryPreheatKey(overview)
  if (!preheatKey || projectDiscoveryPreheatKeys.get(sessionId) === preheatKey) {
    return
  }

  projectDiscoveryPreheatKeys.set(sessionId, preheatKey)
  try {
    await rescanChatSessionProjectDiscovery(sessionId)
  } catch (error) {
    projectDiscoveryPreheatKeys.delete(sessionId)
    throw error
  }
}

/**
 * 用户即将发出一条普通消息前：恢复 payload、对齐 workspace roots，
 * 再按当前 root 指纹按需预热项目发现。切换会话不会走这里。
 */
export async function prepareWorkspaceForOutboundMessage(
  sessionId: string,
  deps: ChatOutboundWorkspaceDeps
): Promise<void> {
  await deps.ensureWorkspacePayloadsHydrated(sessionId)
  if (hasPersistedSessionWorkspace(sessionId)) {
    const overview = await ensureSessionWorkspaceHydratedWithIpc(sessionId)
    await preheatProjectDiscoveryForOutboundMessage(sessionId, overview)
  }
}

export type ActiveChatSessionWorkspaceSyncInput = ChatOutboundWorkspaceDeps

/**
 * 当前聊天会话成为 active 时：只做 payload → 主进程工作区 hydration。
 * 项目发现预热只在用户开始发送消息时触发，避免切换会话初始化一批 kernel。
 * 吞掉错误，与 useChat 内联 effect 行为一致，避免未处理 rejection。
 */
export async function syncWorkspaceForActiveChatSession(
  sessionId: string,
  input: ActiveChatSessionWorkspaceSyncInput
): Promise<void> {
  try {
    await input.ensureWorkspacePayloadsHydrated(sessionId)
    await ensureSessionWorkspaceHydratedWithIpc(sessionId)
  } catch (error) {
    log.debug('同步活动聊天会话工作区失败，保持会话切换流程继续', {
      sessionId,
      error: String(error),
    })
  }
}
