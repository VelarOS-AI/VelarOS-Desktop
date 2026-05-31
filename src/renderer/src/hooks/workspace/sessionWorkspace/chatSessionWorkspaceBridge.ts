/**
 * 聊天侧「工作区」编排：把大 payload 恢复、主进程 roots 对齐、发送前项目发现预热
 * 收敛到少数入口，避免 useChat / sendMessage 各自拼一套顺序。
 */
import { Result } from '@shared/result'
import type { SystemOverview } from '@shared/types'
import { rescanChatSessionProjectDiscovery } from '@hooks/chat/runtime/ipc/chatWorkspaceIpcEffects'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import {
  branchActiveRootScope,
  resolveSessionBranchActiveRoot,
} from '@hooks/chat/state/session/sessionBranches.pure'
import { rendererIpc } from '@/ipc'

import { ensureSessionWorkspaceHydratedWithIpc } from './hydrationIpc'
import { hasPersistedSessionWorkspace } from './persistedWorkspace'

const log = Log.tag('chat-session-workspace-bridge')

export interface ChatOutboundWorkspaceDeps {
  ensureWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
}

export interface ActiveChatSessionWorkspaceSyncInput extends ChatOutboundWorkspaceDeps {
  /** 读取当前 chat session，用于把活动分支 worktree 与 main 活动根重新对齐。 */
  getSession?: () => Nullable<ChatSession>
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

async function reconcileBranchActiveRoot(session: ChatSession): Promise<void> {
  // 仅对「非 main 分支」重建活动根：worktree 根不会进 persisted activeRoot（不在可选 roots 内），
  // 必须据 activeBranchId 重新指向。main 分支的活动根由常规 hydration 处理，且应尊重用户手动选择，
  // 此处不插手，避免把多根会话的手动活动根强行拉回 sourceRoot。
  if (branchActiveRootScope(session) !== 'branch-managed') {
    return
  }
  const branchRoot = resolveSessionBranchActiveRoot(session)
  if (!isPresent(branchRoot)) {
    return
  }

  const overview = Result.unwrap(await rendererIpc.workspace.getSystemOverview(session.id))
  if (overview.activeWorkspaceRoot === branchRoot) {
    return
  }

  // 分支 worktree 走 branch-managed：不写入 roots、不持久化（投影会把 activeRoot 写成 null）。
  await rendererIpc.workspace.setActiveWorkspaceRoot(session.id, branchRoot, 'branch-managed')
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

/**
 * 当前聊天会话成为 active 时：payload → 主进程工作区 hydration → 活动分支活动根对齐。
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
    const session = input.getSession?.()
    if (isPresent(session) && session.id === sessionId) {
      await reconcileBranchActiveRoot(session)
    }
  } catch (error) {
    log.debug('同步活动聊天会话工作区失败，保持会话切换流程继续', {
      sessionId,
      error: String(error),
    })
  }
}
