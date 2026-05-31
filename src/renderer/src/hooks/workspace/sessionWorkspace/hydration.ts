/**
 * 会话工作区：与主进程对齐。
 *
 * 策略分两支：
 * 1) 主进程尚无用户项目根、但本地存储有记录：把根列表和活动根推回主进程，用于冷启动恢复。
 * 2) 主进程已有用户根：只做活动根协调。当持久化状态仍指向会话根，
 *    而主进程已激活某个尚未写入持久化根列表的用户目录时，信任主进程，
 *    避免把绑定拉回旧会话根。
 *
 * 对齐结束后写回本地存储并通知订阅方。
 */
import { Result, type Result as ResultValue } from '@shared/result'
import type { SystemOverview, SystemWorkspaceRootScope } from '@shared/types'

import { loadPersistedSessionWorkspace, type PersistedSessionWorkspace } from './persistedWorkspace'
import { persistSessionWorkspaceOverview } from './sessionSync'

export interface SessionWorkspaceHydrationApi {
  addWorkspaceRoot: (
    sessionId: string,
    path: string
  ) => Promise<ResultValue<SystemOverview>>
  enterBrowserSite: (sessionId: string, url: string) => Promise<ResultValue<SystemOverview>>
  getSystemOverview: (sessionId: string) => Promise<ResultValue<SystemOverview>>
  setActiveWorkspaceRoot: (
    sessionId: string,
    path: string,
    scope?: SystemWorkspaceRootScope
  ) => Promise<ResultValue<SystemOverview>>
}

function shouldHydrateSessionWorkspace(
  overview: SystemOverview,
  workspace: PersistedSessionWorkspace
): boolean {
  const configuredRoots = overview.workspaceRoots.filter((root) => root.source === 'user')
  return (
    configuredRoots.isEmpty && (!workspace.roots.isEmpty || isPresent(workspace.activeRoot))
  )
}

/**
 * 当主进程已持有用户项目根时，决定是否需要 setActiveWorkspaceRoot。
 * 纯策略 + IPC；不读写 localStorage。
 */
function persistedUserRootsContain(
  workspace: PersistedSessionWorkspace,
  candidatePath: string
): boolean {
  const normalized = candidatePath.trim()
  if (normalized.isEmpty) {
    return false
  }

  return workspace.roots.some((root) => root.trim() === normalized)
}

async function reconcileActiveWorkspaceWithPersist(
  sessionId: string,
  overview: SystemOverview,
  workspace: PersistedSessionWorkspace,
  api: SessionWorkspaceHydrationApi
): Promise<SystemOverview> {
  const persistedActiveRootEntry =
    overview.workspaceRoots.find((root) => root.path === workspace.activeRoot) || null

  if (persistedActiveRootEntry) {
    if (overview.activeWorkspaceRoot === persistedActiveRootEntry.path) {
      return overview
    }

    const currentActiveEntry =
      overview.workspaceRoots.find((root) => root.path === overview.activeWorkspaceRoot) || null

    if (
      currentActiveEntry?.source === 'user' &&
      persistedActiveRootEntry.source === 'user' &&
      persistedActiveRootEntry.path !== currentActiveEntry.path
    ) {
      return overview
    }

    if (
      persistedActiveRootEntry.source === 'session' &&
      currentActiveEntry?.source === 'user' &&
      !persistedUserRootsContain(workspace, currentActiveEntry.path)
    ) {
      return overview
    }

    return Result.unwrap(await api.setActiveWorkspaceRoot(sessionId, persistedActiveRootEntry.path))
  }

  const userRoots = overview.workspaceRoots.filter((root) => root.source === 'user')
  const fallbackUserRoot = userRoots.at(-1)?.path || null

  if (!fallbackUserRoot) {
    return overview
  }

  const activeRoot = overview.activeWorkspaceRoot
  const activeRootEntry = overview.workspaceRoots.find((root) => root.path === activeRoot) || null

  return activeRootEntry?.source === 'user'
    ? overview
    : Result.unwrap(await api.setActiveWorkspaceRoot(sessionId, fallbackUserRoot))
}

async function pushPersistedRootsToMainProcess(
  sessionId: string,
  overview: SystemOverview,
  persistedWorkspace: PersistedSessionWorkspace,
  api: SessionWorkspaceHydrationApi
): Promise<SystemOverview> {
  let next = overview
  for (const root of persistedWorkspace.roots) {
    next = Result.unwrap(await api.addWorkspaceRoot(sessionId, root))
  }

  const sessionRootPath =
    next.workspaceRoots.find((root) => root.source === 'session')?.path || null
  const userRoots = next.workspaceRoots.filter((root) => root.source === 'user')
  const preferredUserRoot = userRoots.at(-1)?.path || null
  const restoreActiveRoot = persistedWorkspace.activeRoot ?? preferredUserRoot ?? sessionRootPath

  if (restoreActiveRoot) {
    next = Result.unwrap(await api.setActiveWorkspaceRoot(sessionId, restoreActiveRoot))
  }

  return next
}

const hydrationInFlight = new Map<string, Promise<SystemOverview>>()

export async function ensureSessionWorkspaceHydrated(
  sessionId: string,
  api: SessionWorkspaceHydrationApi
): Promise<SystemOverview> {
  const existing = hydrationInFlight.get(sessionId)
  if (existing) return existing

  const promise = runSessionWorkspaceHydration(sessionId, api).finally(() => {
    hydrationInFlight.delete(sessionId)
  })
  hydrationInFlight.set(sessionId, promise)
  return promise
}

async function runSessionWorkspaceHydration(
  sessionId: string,
  api: SessionWorkspaceHydrationApi
): Promise<SystemOverview> {
  const persistedWorkspace = loadPersistedSessionWorkspace(sessionId)
  let overview = Result.unwrap(await api.getSystemOverview(sessionId))

  if (shouldHydrateSessionWorkspace(overview, persistedWorkspace)) {
    overview = await pushPersistedRootsToMainProcess(sessionId, overview, persistedWorkspace, api)
  } else {
    overview = await reconcileActiveWorkspaceWithPersist(
      sessionId,
      overview,
      persistedWorkspace,
      api
    )
  }

  if (persistedWorkspace.browserSiteUrl && !overview.browserSiteContext) {
    overview = Result.unwrap(
      await api.enterBrowserSite(sessionId, persistedWorkspace.browserSiteUrl)
    )
  }

  persistSessionWorkspaceOverview(sessionId, overview)
  return overview
}
