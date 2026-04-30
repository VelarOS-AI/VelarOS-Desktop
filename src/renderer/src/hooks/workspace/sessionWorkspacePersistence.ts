import { Result } from '@shared/result'
import type { SystemOverview } from '@shared/types'

const SESSION_WORKSPACE_STORAGE_KEY = 'velaros-desktop.chat.session-workspaces.v1'
const SESSION_WORKSPACE_CHANGED_EVENT = 'velaros:session-workspace-changed'

export interface PersistedSessionWorkspace {
  roots: string[]
  activeRoot: string | null
  browserSiteUrl: string | null
  browserSiteUrls: string[]
}

export interface SessionWorkspaceChangedEventDetail {
  sessionId: string
  overview: SystemOverview
}

const EmptyPersistedSessionWorkspace: PersistedSessionWorkspace = {
  roots: [],
  activeRoot: null,
  browserSiteUrl: null,
  browserSiteUrls: [],
}

function normalizeWorkspaceRoots(roots: string[]): string[] {
  return roots
    .map((root) => root.trim())
    .filter((root, index, allRoots) => !root.isBlank && allRoots.indexOf(root) === index)
}

function getBrowserSiteKey(url: string): string {
  const rawUrl = url.trim()
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(rawUrl) ? rawUrl : `https://${rawUrl}`

  try {
    const parsedUrl = new URL(candidate)
    return parsedUrl.origin && parsedUrl.origin !== 'null'
      ? parsedUrl.origin.toLowerCase()
      : parsedUrl.toString().replace(/[?#].*$/, '')
  } catch {
    return rawUrl.toLowerCase()
  }
}

function normalizeBrowserSiteUrls(urls: string[]): string[] {
  const seenKeys = new Set<string>()
  const normalizedUrls: string[] = []

  for (const url of urls) {
    const normalizedUrl = url.trim()
    if (!normalizedUrl) {
      continue
    }

    const siteKey = getBrowserSiteKey(normalizedUrl)
    if (seenKeys.has(siteKey)) {
      continue
    }

    seenKeys.add(siteKey)
    normalizedUrls.push(normalizedUrl)
  }

  return normalizedUrls.slice(0, 12)
}

function mergeBrowserSiteUrls(
  previousUrls: string[],
  nextUrl: string | null | undefined
): string[] {
  const normalizedNextUrl = nextUrl?.trim() || null
  if (!normalizedNextUrl) {
    return normalizeBrowserSiteUrls(previousUrls)
  }

  return normalizeBrowserSiteUrls([normalizedNextUrl, ...previousUrls])
}

function loadPersistedWorkspaceMap(): Record<string, PersistedSessionWorkspace> {
  if (typeof window === 'undefined') {
    return {}
  }

  try {
    const raw = window.localStorage.getItem(SESSION_WORKSPACE_STORAGE_KEY)

    if (!raw) {
      return {}
    }

    const parsed = JSON.parse(raw) as Record<string, Partial<PersistedSessionWorkspace>>
    const entries = Object.entries(parsed).map(([sessionId, workspace]) => [
      sessionId,
      {
        roots: normalizeWorkspaceRoots(Array.isArray(workspace?.roots) ? workspace.roots : []),
        activeRoot: workspace?.activeRoot?.trim() || null,
        browserSiteUrl:
          typeof workspace?.browserSiteUrl === 'string'
            ? workspace.browserSiteUrl.trim() || null
            : null,
        browserSiteUrls: normalizeBrowserSiteUrls([
          ...(typeof workspace?.browserSiteUrl === 'string' ? [workspace.browserSiteUrl] : []),
          ...(Array.isArray(workspace?.browserSiteUrls) ? workspace.browserSiteUrls : []),
        ]),
      } satisfies PersistedSessionWorkspace,
    ])

    return Object.fromEntries(entries)
  } catch {
    return {}
  }
}

function persistWorkspaceMap(workspaceMap: Record<string, PersistedSessionWorkspace>): void {
  if (typeof window === 'undefined') {
    return
  }

  try {
    window.localStorage.setItem(SESSION_WORKSPACE_STORAGE_KEY, JSON.stringify(workspaceMap))
  } catch {
    // 忽略本地存储失败，避免影响聊天主流程
  }
}

export function loadPersistedSessionWorkspace(sessionId: string): PersistedSessionWorkspace {
  return loadPersistedWorkspaceMap()[sessionId] ?? EmptyPersistedSessionWorkspace
}

export function hasPersistedSessionWorkspace(sessionId: string): boolean {
  const workspace = loadPersistedSessionWorkspace(sessionId)
  return (
    workspace.roots.length > 0 ||
    workspace.activeRoot !== null ||
    workspace.browserSiteUrl !== null ||
    workspace.browserSiteUrls.length > 0
  )
}

export function clearPersistedSessionWorkspace(sessionId: string): void {
  const workspaceMap = loadPersistedWorkspaceMap()

  if (!(sessionId in workspaceMap)) {
    return
  }

  delete workspaceMap[sessionId]
  persistWorkspaceMap(workspaceMap)
}

export function toPersistedSessionWorkspace(
  overview: SystemOverview,
  previousWorkspace: PersistedSessionWorkspace = EmptyPersistedSessionWorkspace
): PersistedSessionWorkspace {
  const roots = normalizeWorkspaceRoots(
    overview.workspaceRoots.filter((root) => root.source === 'user').map((root) => root.path)
  )
  const activeRoot =
    overview.activeWorkspaceRoot && roots.includes(overview.activeWorkspaceRoot)
      ? overview.activeWorkspaceRoot
      : null

  return {
    roots,
    activeRoot,
    browserSiteUrl: overview.browserSiteContext?.url ?? null,
    browserSiteUrls: mergeBrowserSiteUrls(
      previousWorkspace.browserSiteUrls,
      overview.browserSiteContext?.url ?? null
    ),
  }
}

export function persistSessionWorkspace(
  sessionId: string,
  workspace: PersistedSessionWorkspace
): void {
  const normalizedWorkspace = {
    roots: normalizeWorkspaceRoots(workspace.roots),
    activeRoot: workspace.activeRoot?.trim() || null,
    browserSiteUrl: workspace.browserSiteUrl?.trim() || null,
    browserSiteUrls: normalizeBrowserSiteUrls(workspace.browserSiteUrls),
  } satisfies PersistedSessionWorkspace

  if (
    !normalizedWorkspace.roots.length &&
    normalizedWorkspace.activeRoot === null &&
    normalizedWorkspace.browserSiteUrl === null &&
    normalizedWorkspace.browserSiteUrls.length === 0
  ) {
    clearPersistedSessionWorkspace(sessionId)
    return
  }

  const workspaceMap = loadPersistedWorkspaceMap()
  workspaceMap[sessionId] = normalizedWorkspace
  persistWorkspaceMap(workspaceMap)
}

export function persistSessionWorkspaceOverview(
  sessionId: string,
  overview: SystemOverview
): PersistedSessionWorkspace {
  const workspace = toPersistedSessionWorkspace(overview, loadPersistedSessionWorkspace(sessionId))
  persistSessionWorkspace(sessionId, workspace)
  notifySessionWorkspaceChanged(sessionId, overview)
  return workspace
}

export function subscribeSessionWorkspaceChanged(
  listener: (detail: SessionWorkspaceChangedEventDetail) => void
): () => void {
  const handler = (event: Event): void => {
    listener((event as CustomEvent<SessionWorkspaceChangedEventDetail>).detail)
  }

  window.addEventListener(SESSION_WORKSPACE_CHANGED_EVENT, handler)
  return () => window.removeEventListener(SESSION_WORKSPACE_CHANGED_EVENT, handler)
}

function notifySessionWorkspaceChanged(sessionId: string, overview: SystemOverview): void {
  if (typeof window === 'undefined') {
    return
  }

  window.dispatchEvent(
    new CustomEvent<SessionWorkspaceChangedEventDetail>(SESSION_WORKSPACE_CHANGED_EVENT, {
      detail: {
        sessionId,
        overview,
      },
    })
  )
}

function shouldHydrateSessionWorkspace(
  overview: SystemOverview,
  workspace: PersistedSessionWorkspace
): boolean {
  const configuredRoots = overview.workspaceRoots.filter((root) => root.source === 'user')
  return (
    configuredRoots.length === 0 && (workspace.roots.length > 0 || workspace.activeRoot !== null)
  )
}

async function preferUserWorkspaceRoot(
  sessionId: string,
  overview: SystemOverview
): Promise<SystemOverview> {
  const firstUserRoot = overview.workspaceRoots.find((root) => root.source === 'user')?.path ?? null

  if (!firstUserRoot) {
    return overview
  }

  const activeRoot = overview.activeWorkspaceRoot
  const activeRootEntry = overview.workspaceRoots.find((root) => root.path === activeRoot) ?? null

  if (activeRootEntry?.source === 'user') {
    return overview
  }

  return Result.unwrap(await window.api.setActiveWorkspaceRoot(sessionId, firstUserRoot))
}

export async function ensureSessionWorkspaceHydrated(sessionId: string): Promise<SystemOverview> {
  const persistedWorkspace = loadPersistedSessionWorkspace(sessionId)
  let overview = Result.unwrap(await window.api.getSystemOverview(sessionId))

  if (shouldHydrateSessionWorkspace(overview, persistedWorkspace)) {
    for (const root of persistedWorkspace.roots) {
      overview = Result.unwrap(await window.api.addWorkspaceRoot(sessionId, root))
    }

    const sessionRootPath =
      overview.workspaceRoots.find((root) => root.source === 'session')?.path ?? null
    const firstUserRoot =
      overview.workspaceRoots.find((root) => root.source === 'user')?.path ?? null
    const restoreActiveRoot = persistedWorkspace.activeRoot ?? firstUserRoot ?? sessionRootPath

    if (restoreActiveRoot) {
      overview = Result.unwrap(
        await window.api.setActiveWorkspaceRoot(sessionId, restoreActiveRoot)
      )
    }
  } else {
    overview = await preferUserWorkspaceRoot(sessionId, overview)
  }

  if (persistedWorkspace.browserSiteUrl && !overview.browserSiteContext) {
    overview = Result.unwrap(
      await window.api.enterBrowserSite(sessionId, persistedWorkspace.browserSiteUrl)
    )
  }

  persistSessionWorkspaceOverview(sessionId, overview)
  return overview
}
