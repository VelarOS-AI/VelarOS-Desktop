import { Result } from '@shared/result'
import type {
  BrowserNavigationHistoryEntry,
  BrowserNavigationHistoryRestore,
  SystemOverview,
} from '@shared/types'
import { getBrowserSiteKey, normalizeBrowserDisplayUrl } from '@/utils/browser/browserAddress.utils'

const SESSION_WORKSPACE_STORAGE_KEY = 'velaros-desktop.chat.session-workspaces.v1'
const SESSION_WORKSPACE_CHANGED_EVENT = 'velaros:session-workspace-changed'
const MaxBrowserHistoryEntries = 50

export interface PersistedSessionWorkspace {
  roots: string[]
  activeRoot: string | null
  browserSiteUrl: string | null
  browserSiteUrls: string[]
  browserNavigationHistory: BrowserNavigationHistoryEntry[]
  browserNavigationHistoryIndex: number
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
  browserNavigationHistory: [],
  browserNavigationHistoryIndex: -1,
}

function normalizeWorkspaceRoots(roots: string[]): string[] {
  return roots
    .map((root) => root.trim())
    .filter((root, index, allRoots) => !root.isBlank && allRoots.indexOf(root) === index)
}

function normalizeBrowserSiteUrls(urls: string[]): string[] {
  const seenKeys = new Set<string>()
  const normalizedUrls: string[] = []

  for (const url of urls) {
    const normalizedUrl = normalizeBrowserDisplayUrl(url)
    if (!normalizedUrl) {
      continue
    }

    const siteKey = getBrowserSiteKey(normalizedUrl)
    if (!siteKey || seenKeys.has(siteKey)) {
      continue
    }

    seenKeys.add(siteKey)
    normalizedUrls.push(normalizedUrl)
  }

  return normalizedUrls.slice(0, 12)
}

function normalizeBrowserNavigationHistoryEntries(
  entries: Array<Partial<BrowserNavigationHistoryEntry> | string>
): BrowserNavigationHistoryEntry[] {
  const normalizedEntries: BrowserNavigationHistoryEntry[] = []

  for (const entry of entries) {
    const rawUrl = typeof entry === 'string' ? entry : entry.url
    const normalizedUrl = normalizeBrowserDisplayUrl(rawUrl)
    if (!normalizedUrl) {
      continue
    }

    const lastEntry = normalizedEntries[normalizedEntries.length - 1]
    if (lastEntry?.url === normalizedUrl) {
      continue
    }

    const title = typeof entry === 'string' ? null : entry.title
    const pageState = typeof entry === 'string' ? null : entry.pageState
    normalizedEntries.push({
      url: normalizedUrl,
      title: typeof title === 'string' && title.trim() ? title.trim() : null,
      pageState: typeof pageState === 'string' && pageState ? pageState : null,
    })
  }

  return normalizedEntries.slice(-MaxBrowserHistoryEntries)
}

function normalizeBrowserNavigationHistoryIndex(
  index: number | null | undefined,
  entries: BrowserNavigationHistoryEntry[]
): number {
  if (!entries.length) {
    return -1
  }

  if (!Number.isInteger(index)) {
    return entries.length - 1
  }

  return Math.min(Math.max(index as number, 0), entries.length - 1)
}

function getLegacyBrowserNavigationHistoryUrls(
  browserSiteUrl: string | null,
  browserSiteUrls: string[]
): string[] {
  const urls = [...browserSiteUrls].reverse()
  if (browserSiteUrl && urls[urls.length - 1] !== browserSiteUrl) {
    urls.push(browserSiteUrl)
  }

  return urls
}

function mergeBrowserSiteUrls(
  previousUrls: string[],
  nextUrl: string | null | undefined
): string[] {
  const normalizedNextUrl = normalizeBrowserDisplayUrl(nextUrl)
  if (!normalizedNextUrl) {
    return normalizeBrowserSiteUrls(previousUrls)
  }

  return normalizeBrowserSiteUrls([normalizedNextUrl, ...previousUrls])
}

function mergeBrowserNavigationHistory(
  previousWorkspace: PersistedSessionWorkspace,
  nextUrl: string | null | undefined
): {
  entries: BrowserNavigationHistoryEntry[]
  index: number
} {
  const previousEntries = normalizeBrowserNavigationHistoryEntries(
    previousWorkspace.browserNavigationHistory
  )
  const previousIndex = normalizeBrowserNavigationHistoryIndex(
    previousWorkspace.browserNavigationHistoryIndex,
    previousEntries
  )
  const normalizedNextUrl = normalizeBrowserDisplayUrl(nextUrl)

  if (!normalizedNextUrl) {
    return {
      entries: previousEntries,
      index: previousIndex,
    }
  }

  if (previousIndex >= 0 && previousEntries[previousIndex]?.url === normalizedNextUrl) {
    return {
      entries: previousEntries,
      index: previousIndex,
    }
  }

  for (let index = previousEntries.length - 1; index >= 0; index -= 1) {
    if (previousEntries[index]?.url === normalizedNextUrl) {
      return {
        entries: previousEntries,
        index,
      }
    }
  }

  const baseEntries = previousIndex >= 0 ? previousEntries.slice(0, previousIndex + 1) : []
  if (baseEntries[baseEntries.length - 1]?.url !== normalizedNextUrl) {
    baseEntries.push({
      url: normalizedNextUrl,
      title: null,
    })
  }

  const entries = normalizeBrowserNavigationHistoryEntries(baseEntries)
  return {
    entries,
    index: entries.length - 1,
  }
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
    const entries = Object.entries(parsed).map(([sessionId, workspace]) => {
      const browserSiteUrl =
        typeof workspace?.browserSiteUrl === 'string'
          ? normalizeBrowserDisplayUrl(workspace.browserSiteUrl)
          : null
      const browserSiteUrls = normalizeBrowserSiteUrls([
        ...(typeof workspace?.browserSiteUrl === 'string' ? [workspace.browserSiteUrl] : []),
        ...(Array.isArray(workspace?.browserSiteUrls) ? workspace.browserSiteUrls : []),
      ])
      const browserNavigationHistory = normalizeBrowserNavigationHistoryEntries(
        Array.isArray(workspace?.browserNavigationHistory)
          ? workspace.browserNavigationHistory
          : getLegacyBrowserNavigationHistoryUrls(browserSiteUrl, browserSiteUrls)
      )

      return [
        sessionId,
        {
          roots: normalizeWorkspaceRoots(Array.isArray(workspace?.roots) ? workspace.roots : []),
          activeRoot: workspace?.activeRoot?.trim() || null,
          browserSiteUrl,
          browserSiteUrls,
          browserNavigationHistory,
          browserNavigationHistoryIndex: normalizeBrowserNavigationHistoryIndex(
            typeof workspace?.browserNavigationHistoryIndex === 'number'
              ? workspace.browserNavigationHistoryIndex
              : undefined,
            browserNavigationHistory
          ),
        } satisfies PersistedSessionWorkspace,
      ]
    })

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
    workspace.browserSiteUrls.length > 0 ||
    workspace.browserNavigationHistory.length > 0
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
  previousWorkspace: PersistedSessionWorkspace = EmptyPersistedSessionWorkspace,
  navigationHistory?: BrowserNavigationHistoryRestore | null
): PersistedSessionWorkspace {
  const roots = normalizeWorkspaceRoots(
    overview.workspaceRoots.filter((root) => root.source === 'user').map((root) => root.path)
  )
  const selectableRoots = normalizeWorkspaceRoots(overview.workspaceRoots.map((root) => root.path))
  const activeRoot =
    overview.activeWorkspaceRoot && selectableRoots.includes(overview.activeWorkspaceRoot)
      ? overview.activeWorkspaceRoot
      : null

  const browserNavigationHistoryEntries = navigationHistory
    ? normalizeBrowserNavigationHistoryEntries(navigationHistory.entries)
    : null
  const browserNavigationHistory = browserNavigationHistoryEntries?.length
    ? {
        entries: browserNavigationHistoryEntries,
        index: normalizeBrowserNavigationHistoryIndex(
          navigationHistory?.index,
          browserNavigationHistoryEntries
        ),
      }
    : mergeBrowserNavigationHistory(previousWorkspace, overview.browserSiteContext?.url ?? null)

  return {
    roots,
    activeRoot,
    browserSiteUrl: normalizeBrowserDisplayUrl(overview.browserSiteContext?.url),
    browserSiteUrls: mergeBrowserSiteUrls(
      previousWorkspace.browserSiteUrls,
      overview.browserSiteContext?.url ?? null
    ),
    browserNavigationHistory: browserNavigationHistory.entries,
    browserNavigationHistoryIndex: browserNavigationHistory.index,
  }
}

export function persistSessionWorkspace(
  sessionId: string,
  workspace: PersistedSessionWorkspace
): void {
  const browserNavigationHistory = normalizeBrowserNavigationHistoryEntries(
    workspace.browserNavigationHistory
  )
  const normalizedWorkspace = {
    roots: normalizeWorkspaceRoots(workspace.roots),
    activeRoot: workspace.activeRoot?.trim() || null,
    browserSiteUrl: normalizeBrowserDisplayUrl(workspace.browserSiteUrl),
    browserSiteUrls: normalizeBrowserSiteUrls(workspace.browserSiteUrls),
    browserNavigationHistory,
    browserNavigationHistoryIndex: normalizeBrowserNavigationHistoryIndex(
      workspace.browserNavigationHistoryIndex,
      browserNavigationHistory
    ),
  } satisfies PersistedSessionWorkspace

  if (
    !normalizedWorkspace.roots.length &&
    normalizedWorkspace.activeRoot === null &&
    normalizedWorkspace.browserSiteUrl === null &&
    normalizedWorkspace.browserSiteUrls.length === 0 &&
    normalizedWorkspace.browserNavigationHistory.length === 0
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
  overview: SystemOverview,
  navigationHistory?: BrowserNavigationHistoryRestore | null
): PersistedSessionWorkspace {
  const workspace = toPersistedSessionWorkspace(
    overview,
    loadPersistedSessionWorkspace(sessionId),
    navigationHistory
  )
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
  overview: SystemOverview,
  workspace: PersistedSessionWorkspace,
  api: typeof window.api
): Promise<SystemOverview> {
  const persistedActiveRootEntry =
    overview.workspaceRoots.find((root) => root.path === workspace.activeRoot) ?? null

  if (persistedActiveRootEntry) {
    if (overview.activeWorkspaceRoot === persistedActiveRootEntry.path) {
      return overview
    }

    return Result.unwrap(
      await api.setActiveWorkspaceRoot(sessionId, persistedActiveRootEntry.path)
    )
  }

  const firstUserRoot = overview.workspaceRoots.find((root) => root.source === 'user')?.path ?? null

  if (!firstUserRoot) {
    return overview
  }

  const activeRoot = overview.activeWorkspaceRoot
  const activeRootEntry = overview.workspaceRoots.find((root) => root.path === activeRoot) ?? null

  if (activeRootEntry?.source === 'user') {
    return overview
  }

  return Result.unwrap(await api.setActiveWorkspaceRoot(sessionId, firstUserRoot))
}

/**
 * In-flight hydration promises keyed by sessionId.
 * Deduplicates concurrent calls from useChat.tsx and useSessionWorkspace
 * that are both triggered by the same session switch, preventing the double
 * workspace refresh the user sees as two page reloads.
 */
const _hydrationInFlight = new Map<string, Promise<SystemOverview>>()

export async function ensureSessionWorkspaceHydrated(
  sessionId: string,
  api: typeof window.api = window.api
): Promise<SystemOverview> {
  const existing = _hydrationInFlight.get(sessionId)
  if (existing) return existing

  const promise = _doEnsureSessionWorkspaceHydrated(sessionId, api).finally(() => {
    _hydrationInFlight.delete(sessionId)
  })
  _hydrationInFlight.set(sessionId, promise)
  return promise
}

async function _doEnsureSessionWorkspaceHydrated(
  sessionId: string,
  api: typeof window.api = window.api
): Promise<SystemOverview> {
  const persistedWorkspace = loadPersistedSessionWorkspace(sessionId)
  let overview = Result.unwrap(await api.getSystemOverview(sessionId))

  if (shouldHydrateSessionWorkspace(overview, persistedWorkspace)) {
    for (const root of persistedWorkspace.roots) {
      overview = Result.unwrap(await api.addWorkspaceRoot(sessionId, root))
    }

    const sessionRootPath =
      overview.workspaceRoots.find((root) => root.source === 'session')?.path ?? null
    const firstUserRoot =
      overview.workspaceRoots.find((root) => root.source === 'user')?.path ?? null
    const restoreActiveRoot = persistedWorkspace.activeRoot ?? firstUserRoot ?? sessionRootPath

    if (restoreActiveRoot) {
      overview = Result.unwrap(
        await api.setActiveWorkspaceRoot(sessionId, restoreActiveRoot)
      )
    }
  } else {
    overview = await preferUserWorkspaceRoot(sessionId, overview, persistedWorkspace, api)
  }

  if (persistedWorkspace.browserSiteUrl && !overview.browserSiteContext) {
    overview = Result.unwrap(
      await api.enterBrowserSite(sessionId, persistedWorkspace.browserSiteUrl)
    )
  }

  persistSessionWorkspaceOverview(sessionId, overview)
  return overview
}
