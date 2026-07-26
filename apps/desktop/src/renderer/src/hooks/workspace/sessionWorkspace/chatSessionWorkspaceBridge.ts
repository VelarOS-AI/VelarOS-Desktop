/**
 * 聊天侧「工作区」编排：把大 payload 恢复、主进程 roots 对齐、发送前项目发现预热
 * 收敛到少数入口，避免 useChat / sendMessage 各自拼一套顺序。
 */
import { isEmpty, isPresent, Log } from '@velaros-ai/core'
import { Result } from '@velaros-ai/core/result'
import type { SystemOverview } from '@velaros-ai/system-tools/contracts'
import { isProjectWorkspaceRootSource } from '@velaros-ai/workspace/contracts'

import type { SpaceBinding } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import type { WorkspaceSpaceKind as WorkspaceSpaceKindValue } from '@shared/capabilities/DesktopCapabilityScopes'
import { getWorkspaceSpaceBinding } from '@components/business/workspace/workspaceSpaceDescriptors'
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
  getSystemOverview?: (sessionId: string) => Promise<ReturnType<typeof Result.ok<SystemOverview>>>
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

  if (isEmpty(projectRoots)) return null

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
/**
 * 声明空间 → 绑定语义（none|site|root）。空间缺席时按 root 语义处理（与历史「非
 * system/browser 即走 root 分支」的兜底一字不差）。
 */
function resolveContextSpaceBinding(space: LooseOptional<WorkspaceSpaceKindValue>): SpaceBinding {
  return isPresent(space) ? getWorkspaceSpaceBinding(space) : 'root'
}

export async function prepareWorkspaceForOutboundMessage(
  sessionId: string,
  deps: ChatOutboundWorkspaceDeps
): Promise<void> {
  await deps.ensureWorkspacePayloadsHydrated(sessionId)

  // 空间可组装（宪章 §2）：同步策略按声明空间的绑定语义分派，不再按枚举硬分派。
  const binding = resolveContextSpaceBinding(deps.activeWorkspaceContextSpace)
  if (binding === 'none') {
    if (deps.workspaceRootApi) {
      await syncSystemWorkspaceForSelectedWorkspaceContext(sessionId, deps.workspaceRootApi)
    }
    return
  }

  if (binding === 'site') {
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
    const binding = resolveContextSpaceBinding(input.activeWorkspaceContextSpace)
    if (binding === 'none') {
      if (input.workspaceRootApi) {
        await syncSystemWorkspaceForSelectedWorkspaceContext(sessionId, input.workspaceRootApi)
      }
      return
    }
    if (binding === 'site') {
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

  if (api.getSystemOverview) {
    try {
      const liveOverview = Result.unwrap(await api.getSystemOverview(sessionId))
      if (liveOverview.browserSiteContext) {
        // browserSiteUrl 是会话成员创建时的身份 URL，不是页面导航后的实时 URL。
        // 发送消息或 workspaceVersion 变化时必须保留主进程已有 context，
        // 否则每次 enterBrowserSite 都会把受控页面拉回初始地址。
        persistSessionWorkspaceOverview(sessionId, liveOverview)
        return liveOverview
      }
    } catch (error) {
      // 读不到实时 context 时保守不改导航；冷启动恢复会由水合链重试。
      log.debug('读取 browser workspace 实时 context 失败，跳过初始 URL 回写', {
        sessionId,
        browserSiteUrl: normalizedBrowserSiteUrl,
        error: String(error),
      })
      return null
    }
  }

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

/**
 * 成员选中/创建后的「声明空间 → 主进程运行态」同步：按空间绑定语义分派
 * （none→system / site→browser / root→active root），防「声明 vs 运行态」双脑分裂。
 * 选中路径的三处同款分支收敛到这里（fire-and-forget 语义由调用方决定）。
 */
export async function syncSelectedWorkspaceContextForSpace(
  target: {
    id: string
    space: WorkspaceSpaceKindValue
    browserSiteUrl?: LooseOptional<string>
    rootPath?: LooseOptional<string>
  },
  api: WorkspaceContextRootSelectionApi
): Promise<void> {
  switch (getWorkspaceSpaceBinding(target.space)) {
    case 'none':
      await syncSystemWorkspaceForSelectedWorkspaceContext(target.id, api)
      return
    case 'site':
      await syncBrowserWorkspaceForSelectedWorkspaceContext(target.id, target.browserSiteUrl, api)
      return
    case 'root':
      await syncWorkspaceRootForSelectedWorkspaceContext(target.id, target.rootPath, api)
      return
  }
}
