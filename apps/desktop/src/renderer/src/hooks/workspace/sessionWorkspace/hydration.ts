/**
 * 工作区状态：与主进程对齐。
 *
 * 策略分两支：
 * 1) 主进程尚无项目根、但本地存储有记录：把根列表和活动根推回主进程，用于冷启动恢复。
 * 2) 主进程已有项目根：只做活动根协调。隐藏 shared space 不参与前端恢复，
 *    避免把绑定拉回旧会话根。
 *
 * 对齐结束后写回本地存储并通知订阅方。
 */
import { isEmpty } from '@velaros-ai/core'
import { Result, type Result as ResultValue } from '@velaros-ai/core/result'
import type { SystemOverview } from '@velaros-ai/system-tools/contracts'
import { isProjectWorkspaceRootSource } from '@velaros-ai/workspace/contracts'

import type { SystemWorkspaceRootScope } from '@velaros/ipc'
import type { SystemWorkspaceRootAddOptions } from '@velaros/ipc'

import { loadPersistedSessionWorkspace, type PersistedSessionWorkspace } from './persistedWorkspace'
import { persistSessionWorkspaceOverview } from './sessionSync'

export interface SessionWorkspaceHydrationApi {
  addWorkspaceRoot: (
    sessionId: string,
    path: string,
    options?: SystemWorkspaceRootAddOptions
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
  const configuredRoots = getProjectWorkspaceRoots(overview)
  const hasPersistedProjectActiveRoot = workspace.activeRoot
    ? workspace.roots.includes(workspace.activeRoot)
    : false
  return isEmpty(configuredRoots) && (!isEmpty(workspace.roots) || hasPersistedProjectActiveRoot)
}

function getProjectWorkspaceRoots(overview: SystemOverview) {
  return overview.workspaceRoots.filter((root) => isProjectWorkspaceRootSource(root.source))
}

/**
 * 当主进程已持有项目根时，决定是否需要 setActiveWorkspaceRoot。
 * 纯策略 + IPC；不读写 localStorage。
 */
async function reconcileActiveWorkspaceWithPersist(
  sessionId: string,
  overview: SystemOverview,
  workspace: PersistedSessionWorkspace,
  api: SessionWorkspaceHydrationApi
): Promise<SystemOverview> {
  const persistedActiveRootEntry =
    overview.workspaceRoots.find((root) => root.path === workspace.activeRoot) || null

  if (persistedActiveRootEntry) {
    if (!isProjectWorkspaceRootSource(persistedActiveRootEntry.source)) return overview

    if (overview.activeWorkspaceRoot === persistedActiveRootEntry.path) return overview

    const currentActiveEntry =
      overview.workspaceRoots.find((root) => root.path === overview.activeWorkspaceRoot) || null

    if (
      currentActiveEntry &&
      isProjectWorkspaceRootSource(currentActiveEntry.source) &&
      isProjectWorkspaceRootSource(persistedActiveRootEntry.source) &&
      persistedActiveRootEntry.path !== currentActiveEntry.path
    )
      return overview

    return Result.unwrap(await api.setActiveWorkspaceRoot(sessionId, persistedActiveRootEntry.path))
  }

  const projectRoots = overview.workspaceRoots.filter((root) =>
    isProjectWorkspaceRootSource(root.source)
  )
  const fallbackProjectRoot = projectRoots.at(-1)?.path || null

  if (!fallbackProjectRoot) return overview

  const activeRoot = overview.activeWorkspaceRoot
  const activeRootEntry = overview.workspaceRoots.find((root) => root.path === activeRoot) || null

  return activeRootEntry && isProjectWorkspaceRootSource(activeRootEntry.source)
    ? overview
    : Result.unwrap(await api.setActiveWorkspaceRoot(sessionId, fallbackProjectRoot))
}

async function pushMissingPersistedRootsToMainProcess(
  sessionId: string,
  overview: SystemOverview,
  persistedWorkspace: PersistedSessionWorkspace,
  api: SessionWorkspaceHydrationApi
): Promise<SystemOverview> {
  const knownRoots = new Set(getProjectWorkspaceRoots(overview).map((root) => root.path))
  let next = overview

  for (const root of persistedWorkspace.roots) {
    if (knownRoots.has(root)) continue

    next = Result.unwrap(await api.addWorkspaceRoot(sessionId, root, { activate: false }))

    for (const projectRoot of getProjectWorkspaceRoots(next)) {
      knownRoots.add(projectRoot.path)
    }
  }

  return next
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

  const projectRoots = next.workspaceRoots.filter((root) =>
    isProjectWorkspaceRootSource(root.source)
  )
  const preferredProjectRoot = projectRoots.at(-1)?.path || null
  const persistedActiveProjectRoot =
    projectRoots.find((root) => root.path === persistedWorkspace.activeRoot)?.path || null
  const restoreActiveRoot = persistedActiveProjectRoot ?? preferredProjectRoot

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
    overview = await pushMissingPersistedRootsToMainProcess(
      sessionId,
      overview,
      persistedWorkspace,
      api
    )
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
