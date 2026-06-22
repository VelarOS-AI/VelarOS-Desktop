/**
 * 聊天侧「工作区」编排：把大 payload 恢复、主进程 roots 对齐、发送前项目发现预热
 * 收敛到少数入口，避免 useChat / sendMessage 各自拼一套顺序。
 */
import { isProjectWorkspaceRootSource } from '@velaros/core/constants/workspaceSpaces'
import { Result } from '@velaros/core/result'
import type { SystemOverview } from '@velaros/core/types'

import { rescanChatSessionProjectDiscovery } from '@hooks/chat/runtime/ipc/chatWorkspaceIpcEffects'

import { ensureSessionWorkspaceHydratedWithIpc } from './hydrationIpc'
import { hasPersistedSessionWorkspace } from './persistedWorkspace'
import { persistSessionWorkspaceOverview } from './sessionSync'

const log = Log.tag('chat-session-workspace-bridge')

export interface ChatOutboundWorkspaceDeps {
  ensureWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
}

export interface WorkspaceContextRootSelectionApi {
  setActiveWorkspaceRoot: (
    sessionId: string,
    path: string
  ) => Promise<ReturnType<typeof Result.ok<SystemOverview>>>
}

export type ActiveChatSessionWorkspaceSyncInput = ChatOutboundWorkspaceDeps & {
  activeWorkspaceContextRootPath?: LooseOptional<string>
  workspaceRootApi?: WorkspaceContextRootSelectionApi
}

const projectDiscoveryPreheatKeys = new Map<string, string>()

function buildProjectDiscoveryPreheatKey(overview: SystemOverview): Nullable<string> {
  const projectRoots = overview.workspaceRoots
    .filter((root) => isProjectWorkspaceRootSource(root.source) && root.exists)
    .map((root) => root.path)
    .sort((left, right) => left.localeCompare(right, 'en'))

  if (projectRoots.isEmpty) return null

  return JSON.stringify({
    activeRoot: overview.activeWorkspaceRoot,
    projectRoots,
  })
}

async function preheatProjectDiscoveryForOutboundMessage(
  sessionId: string,
  overview: SystemOverview
): Promise<void> {
  const preheatKey = buildProjectDiscoveryPreheatKey(overview)
  if (!preheatKey || projectDiscoveryPreheatKeys.get(sessionId) === preheatKey) return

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

/**
 * 当前聊天会话成为 active 时：payload → 主进程工作区 hydration。
 * 项目发现预热只在用户开始发送消息时触发，避免切换会话初始化一批 kernel。
 * 吞掉错误，与 useChat 内联 effect 行为一致，避免未处理 rejection。
 */
export async function syncWorkspaceForActiveChatSession(
  sessionId: string,
  input: ActiveChatSessionWorkspaceSyncInput
): Promise<void> {
  try {
    await input.ensureWorkspacePayloadsHydrated(sessionId)
    const activeContextRootPath = input.activeWorkspaceContextRootPath?.trim()
    if (activeContextRootPath && input.workspaceRootApi) {
      await syncWorkspaceRootForSelectedWorkspaceContext(
        sessionId,
        activeContextRootPath,
        input.workspaceRootApi
      )
      return
    }
    await ensureSessionWorkspaceHydratedWithIpc(sessionId)
  } catch (error) {
    log.debug('同步活动聊天工作区失败，保持会话切换流程继续', {
      sessionId,
      error: String(error),
    })
  }
}

export async function syncWorkspaceRootForSelectedWorkspaceContext(
  sessionId: string,
  rootPath: LooseOptional<string>,
  api: WorkspaceContextRootSelectionApi
): Promise<void> {
  const normalizedRootPath = rootPath?.trim()
  if (!normalizedRootPath) return

  try {
    const overview = Result.unwrap(await api.setActiveWorkspaceRoot(sessionId, normalizedRootPath))
    persistSessionWorkspaceOverview(sessionId, overview)
  } catch (error) {
    log.debug('同步 workspace context active root 失败，保持 context 切换继续', {
      sessionId,
      rootPath: normalizedRootPath,
      error: String(error),
    })
  }
}
