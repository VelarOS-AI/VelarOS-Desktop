/**
 * 工作区状态：与主进程对齐。
 *
 * 策略分两支：
 * 1) 主进程尚无项目根、但本地存储有记录：把根列表和活动根推回主进程，用于冷启动恢复。
 * 2) 主进程已有项目根：补登记缺少的持久根，保留当前有效活动根；当前未绑定时才恢复活动根。
 *
 * 对齐结束后写回本地存储并通知订阅方。
 */
import { type DesktopProjectRootAddOptions, type DesktopSpaceOverview } from '@velaros/ipc'

import { isEmpty } from '@velaros-ai/velaros/core'
import { Result, type Result as ResultValue } from '@velaros-ai/velaros/core/result'

import { loadPersistedSessionWorkspace, type PersistedSessionWorkspace } from './persistedWorkspace'
import { persistSessionWorkspaceOverview } from './sessionSync'

export interface DesktopSpaceHydrationApi {
  desktop: {
    getDesktopSpaceOverview: (sessionId: string) => Promise<ResultValue<DesktopSpaceOverview>>
  }
  project: {
    addProjectRoot: (
      sessionId: string,
      path: string,
      options?: DesktopProjectRootAddOptions
    ) => Promise<ResultValue<DesktopSpaceOverview>>
    setActiveProjectRoot: (
      sessionId: string,
      path: string
    ) => Promise<ResultValue<DesktopSpaceOverview>>
  }
  browser: {
    enterBrowserSite: (sessionId: string, url: string) => Promise<ResultValue<DesktopSpaceOverview>>
  }
}

/** 主进程已选中的有效项目优先；尚未绑定时才恢复持久选择或最后登记的根。 */
async function reconcileActiveWorkspaceWithPersist(
  sessionId: string,
  overview: DesktopSpaceOverview,
  workspace: PersistedSessionWorkspace,
  api: DesktopSpaceHydrationApi
): Promise<DesktopSpaceOverview> {
  const roots = overview.projectRoots
  if (roots.some((root) => root.path === overview.activeProjectRoot)) return overview
  const root = roots.find((root) => root.path === workspace.activeRoot) ?? roots.at(-1)
  if (!root) return overview
  return Result.unwrap(await api.project.setActiveProjectRoot(sessionId, root.path))
}

async function pushMissingPersistedRootsToMainProcess(
  sessionId: string,
  overview: DesktopSpaceOverview,
  persistedWorkspace: PersistedSessionWorkspace,
  api: DesktopSpaceHydrationApi
): Promise<DesktopSpaceOverview> {
  const knownRoots = new Set(overview.projectRoots.map((root) => root.path))
  let next = overview

  for (const root of persistedWorkspace.roots) {
    if (knownRoots.has(root)) continue

    next = Result.unwrap(await api.project.addProjectRoot(sessionId, root, { activate: false }))

    for (const projectRoot of next.projectRoots) {
      knownRoots.add(projectRoot.path)
    }
  }

  return next
}

async function pushPersistedRootsToMainProcess(
  sessionId: string,
  overview: DesktopSpaceOverview,
  persistedWorkspace: PersistedSessionWorkspace,
  api: DesktopSpaceHydrationApi
): Promise<DesktopSpaceOverview> {
  let next = overview
  for (const root of persistedWorkspace.roots) {
    next = Result.unwrap(await api.project.addProjectRoot(sessionId, root))
  }

  const projectRoots = next.projectRoots
  const preferredProjectRoot = projectRoots.at(-1)?.path || null
  const persistedActiveProjectRoot =
    projectRoots.find((root) => root.path === persistedWorkspace.activeRoot)?.path || null
  const restoreActiveRoot = persistedActiveProjectRoot ?? preferredProjectRoot

  if (restoreActiveRoot) {
    next = Result.unwrap(await api.project.setActiveProjectRoot(sessionId, restoreActiveRoot))
  }

  return next
}

const hydrationInFlight = new Map<string, Promise<DesktopSpaceOverview>>()

export async function ensureSessionWorkspaceHydrated(
  sessionId: string,
  api: DesktopSpaceHydrationApi
): Promise<DesktopSpaceOverview> {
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
  api: DesktopSpaceHydrationApi
): Promise<DesktopSpaceOverview> {
  const persistedWorkspace = loadPersistedSessionWorkspace(sessionId)
  let overview = Result.unwrap(await api.desktop.getDesktopSpaceOverview(sessionId))

  if (isEmpty(overview.projectRoots)) {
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
      await api.browser.enterBrowserSite(sessionId, persistedWorkspace.browserSiteUrl)
    )
  }

  persistSessionWorkspaceOverview(sessionId, overview)
  return overview
}
