/**
 * 聊天侧「工作区」编排：把大 payload 恢复、主进程 roots 对齐、发送前项目发现预热
 * 收敛到少数入口，避免 useChat / sendMessage 各自拼一套顺序。
 */
import {
  isProjectWorkspaceRootSource,
  WorkspaceSpaceKind,
  type WorkspaceSpaceKind as WorkspaceSpaceKindValue,
} from '@velaros/core/constants/workspaceSpaces'
import { Result } from '@velaros/core/result'
import type { SystemOverview } from '@velaros/core/types'

import { rescanChatSessionProjectDiscovery } from '@hooks/chat/runtime/ipc/chatWorkspaceIpcEffects'

import { persistSessionWorkspaceOverview } from './sessionSync'

const log = Log.tag('chat-session-workspace-bridge')

export interface ChatOutboundWorkspaceDeps {
  ensureWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
  activeWorkspaceContextRootPath?: LooseOptional<string>
  activeWorkspaceContextBrowserSiteUrl?: LooseOptional<string>
  activeWorkspaceContextSpace?: LooseOptional<WorkspaceSpaceKindValue>
  workspaceRootApi?: WorkspaceContextRootSelectionApi
}

export interface WorkspaceContextRootSelectionApi {
  setActiveWorkspaceRoot: (
    sessionId: string,
    path: string
  ) => Promise<ReturnType<typeof Result.ok<SystemOverview>>>
  setSystemWorkspaceActive?: (
    sessionId: string
  ) => Promise<ReturnType<typeof Result.ok<SystemOverview>>>
  enterBrowserSite?: (
    sessionId: string,
    url: string
  ) => Promise<ReturnType<typeof Result.ok<SystemOverview>>>
}

export type ActiveChatSessionWorkspaceSyncInput = ChatOutboundWorkspaceDeps & {
  activeWorkspaceContextRootPath?: LooseOptional<string>
  activeWorkspaceContextBrowserSiteUrl?: LooseOptional<string>
  activeWorkspaceContextSpace?: LooseOptional<WorkspaceSpaceKindValue>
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
    log.debug('发送前项目发现预热失败，继续发送流程', {
      sessionId,
      error: String(error),
    })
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

  if (deps.activeWorkspaceContextSpace === WorkspaceSpaceKind.System) {
    if (deps.workspaceRootApi) {
      await syncSystemWorkspaceForSelectedWorkspaceContext(sessionId, deps.workspaceRootApi)
    }
    return
  }

  if (deps.activeWorkspaceContextSpace === WorkspaceSpaceKind.Browser) {
    if (deps.workspaceRootApi) {
      await syncBrowserWorkspaceForSelectedWorkspaceContext(
        sessionId,
        deps.activeWorkspaceContextBrowserSiteUrl,
        deps.workspaceRootApi
      )
    }
    return
  }

  const activeContextRootPath = deps.activeWorkspaceContextRootPath?.trim()
  if (activeContextRootPath && deps.workspaceRootApi) {
    const overview = await syncWorkspaceRootForSelectedWorkspaceContext(
      sessionId,
      activeContextRootPath,
      deps.workspaceRootApi
    )
    if (overview) {
      await preheatProjectDiscoveryForOutboundMessage(sessionId, overview)
    }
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
    if (input.activeWorkspaceContextSpace === WorkspaceSpaceKind.System) {
      if (input.workspaceRootApi) {
        await syncSystemWorkspaceForSelectedWorkspaceContext(sessionId, input.workspaceRootApi)
      }
      return
    }
    if (input.activeWorkspaceContextSpace === WorkspaceSpaceKind.Browser) {
      if (input.workspaceRootApi) {
        await syncBrowserWorkspaceForSelectedWorkspaceContext(
          sessionId,
          input.activeWorkspaceContextBrowserSiteUrl,
          input.workspaceRootApi
        )
      }
      return
    }
    if (activeContextRootPath && input.workspaceRootApi) {
      await syncWorkspaceRootForSelectedWorkspaceContext(
        sessionId,
        activeContextRootPath,
        input.workspaceRootApi
      )
    }
  } catch (error) {
    log.debug('同步活动聊天工作区失败，保持会话切换流程继续', {
      sessionId,
      error: String(error),
    })
  }
}

export async function syncBrowserWorkspaceForSelectedWorkspaceContext(
  sessionId: string,
  browserSiteUrl: LooseOptional<string>,
  api: WorkspaceContextRootSelectionApi
): Promise<Nullable<SystemOverview>> {
  const normalizedBrowserSiteUrl = browserSiteUrl?.trim()
  if (!normalizedBrowserSiteUrl || !api.enterBrowserSite) return null

  try {
    const overview = Result.unwrap(await api.enterBrowserSite(sessionId, normalizedBrowserSiteUrl))
    persistSessionWorkspaceOverview(sessionId, overview)
    return overview
  } catch (error) {
    log.debug('同步 browser workspace context 失败，保持 context 切换继续', {
      sessionId,
      browserSiteUrl: normalizedBrowserSiteUrl,
      error: String(error),
    })
    return null
  }
}

export async function syncSystemWorkspaceForSelectedWorkspaceContext(
  sessionId: string,
  api: WorkspaceContextRootSelectionApi
): Promise<Nullable<SystemOverview>> {
  if (!api.setSystemWorkspaceActive) return null

  try {
    const overview = Result.unwrap(await api.setSystemWorkspaceActive(sessionId))
    persistSessionWorkspaceOverview(sessionId, overview)
    return overview
  } catch (error) {
    log.debug('同步 system workspace context 失败，保持 context 切换继续', {
      sessionId,
      error: String(error),
    })
    return null
  }
}

export async function syncWorkspaceRootForSelectedWorkspaceContext(
  sessionId: string,
  rootPath: LooseOptional<string>,
  api: WorkspaceContextRootSelectionApi
): Promise<Nullable<SystemOverview>> {
  const normalizedRootPath = rootPath?.trim()
  if (!normalizedRootPath) return null

  try {
    const overview = Result.unwrap(await api.setActiveWorkspaceRoot(sessionId, normalizedRootPath))
    persistSessionWorkspaceOverview(sessionId, overview)
    return overview
  } catch (error) {
    log.debug('同步 workspace context active root 失败，保持 context 切换继续', {
      sessionId,
      rootPath: normalizedRootPath,
      error: String(error),
    })
    return null
  }
}
