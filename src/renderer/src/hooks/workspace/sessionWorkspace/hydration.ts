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
import { isProjectRootSource } from '@velaros-ai/project/contracts'

import type { DesktopSpaceOverview } from '@velaros/ipc'
import type { DesktopProjectRootScope } from '@velaros/ipc'
import type { DesktopProjectRootAddOptions } from '@velaros/ipc'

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
      path: string,
      scope?: DesktopProjectRootScope
    ) => Promise<ResultValue<DesktopSpaceOverview>>
  }
  browser: {
    enterBrowserSite: (sessionId: string, url: string) => Promise<ResultValue<DesktopSpaceOverview>>
  }
}

function shouldHydrateSessionWorkspace(
  overview: DesktopSpaceOverview,
  workspace: PersistedSessionWorkspace
): boolean {
  const configuredRoots = getProjectProjectRoots(overview)
  const hasPersistedProjectActiveRoot = workspace.activeRoot
    ? workspace.roots.includes(workspace.activeRoot)
    : false
  return isEmpty(configuredRoots) && (!isEmpty(workspace.roots) || hasPersistedProjectActiveRoot)
}

function getProjectProjectRoots(overview: DesktopSpaceOverview) {
  return overview.projectRoots.filter((root) => isProjectRootSource(root.source))
}

/**
 * 当主进程已持有项目根时，决定是否需要 setActiveProjectRoot。
 * 纯策略 + IPC；不读写 localStorage。
 */
async function reconcileActiveWorkspaceWithPersist(
  sessionId: string,
  overview: DesktopSpaceOverview,
  workspace: PersistedSessionWorkspace,
  api: DesktopSpaceHydrationApi
): Promise<DesktopSpaceOverview> {
  const persistedActiveRootEntry =
    overview.projectRoots.find((root) => root.path === workspace.activeRoot) || null

  if (persistedActiveRootEntry) {
    if (!isProjectRootSource(persistedActiveRootEntry.source)) return overview

    if (overview.activeProjectRoot === persistedActiveRootEntry.path) return overview

    const currentActiveEntry =
      overview.projectRoots.find((root) => root.path === overview.activeProjectRoot) || null

    if (
      currentActiveEntry &&
      isProjectRootSource(currentActiveEntry.source) &&
      isProjectRootSource(persistedActiveRootEntry.source) &&
      persistedActiveRootEntry.path !== currentActiveEntry.path
    )
      return overview

    return Result.unwrap(
      await api.project.setActiveProjectRoot(sessionId, persistedActiveRootEntry.path)
    )
  }

  const projectRoots = overview.projectRoots.filter((root) => isProjectRootSource(root.source))
  const fallbackProjectRoot = projectRoots.at(-1)?.path || null

  if (!fallbackProjectRoot) return overview

  const activeRoot = overview.activeProjectRoot
  const activeRootEntry = overview.projectRoots.find((root) => root.path === activeRoot) || null

  return activeRootEntry && isProjectRootSource(activeRootEntry.source)
    ? overview
    : Result.unwrap(await api.project.setActiveProjectRoot(sessionId, fallbackProjectRoot))
}

async function pushMissingPersistedRootsToMainProcess(
  sessionId: string,
  overview: DesktopSpaceOverview,
  persistedWorkspace: PersistedSessionWorkspace,
  api: DesktopSpaceHydrationApi
): Promise<DesktopSpaceOverview> {
  const knownRoots = new Set(getProjectProjectRoots(overview).map((root) => root.path))
  let next = overview

  for (const root of persistedWorkspace.roots) {
    if (knownRoots.has(root)) continue

    next = Result.unwrap(await api.project.addProjectRoot(sessionId, root, { activate: false }))

    for (const projectRoot of getProjectProjectRoots(next)) {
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

  const projectRoots = next.projectRoots.filter((root) => isProjectRootSource(root.source))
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
      await api.browser.enterBrowserSite(sessionId, persistedWorkspace.browserSiteUrl)
    )
  }

  persistSessionWorkspaceOverview(sessionId, overview)
  return overview
}
