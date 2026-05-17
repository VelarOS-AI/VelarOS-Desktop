/**
 * 会话工作区 — 持久化层（renderer localStorage）
 *
 * 只负责：规范化后的 {@link PersistedSessionWorkspace} 读写、与 {@link SystemOverview} 的投影（toPersisted）。
 * 不涉及主进程 IPC、也不派发 UI 事件；调用方在需要时自行组合 sessionSync / hydration。
 */
import type {
  BrowserNavigationHistoryEntry,
  BrowserNavigationHistoryRestore,
  SystemOverview,
} from '@shared/types'
import { getBrowserSiteKey, normalizeBrowserDisplayUrl } from '@utils/browser/browserAddress.utils'

const log =
  typeof Log === 'undefined'
    ? { warn: (): void => undefined }
    : Log.tag('session-workspace-persistence')

export const SESSION_WORKSPACE_STORAGE_KEY = 'velaros-desktop.chat.session-workspaces.v1'

export interface PersistedSessionWorkspace {
  roots: string[]
  activeRoot: Nullable<string>
  browserSiteUrl: Nullable<string>
  browserSiteUrls: string[]
  browserNavigationHistory: BrowserNavigationHistoryEntry[]
  browserNavigationHistoryIndex: number
}

const EmptyPersistedSessionWorkspace: PersistedSessionWorkspace = {
  roots: [],
  activeRoot: null,
  browserSiteUrl: null,
  browserSiteUrls: [],
  browserNavigationHistory: [],
  browserNavigationHistoryIndex: -1,
}

const MaxBrowserHistoryEntries = 50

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

function normalizeBrowserNavigationHistoryIndex(index: number | undefined, entries: BrowserNavigationHistoryEntry[]): number {
  if (!entries.length) {
    return -1
  }

  if (!Number.isInteger(index)) {
    return entries.length - 1
  }

  return Math.min(Math.max(index as number, 0), entries.length - 1)
}

function getLegacyBrowserNavigationHistoryUrls(
  browserSiteUrl: Nullable<string>,
  browserSiteUrls: string[]
): string[] {
  const urls = [...browserSiteUrls].reverse()
  if (browserSiteUrl && urls[urls.length - 1] !== browserSiteUrl) {
    urls.push(browserSiteUrl)
  }

  return urls
}

function mergeBrowserSiteUrls(previousUrls: string[], nextUrl: string | undefined): string[] {
  const normalizedNextUrl = normalizeBrowserDisplayUrl(nextUrl)
  if (!normalizedNextUrl) {
    return normalizeBrowserSiteUrls(previousUrls)
  }

  return normalizeBrowserSiteUrls([normalizedNextUrl, ...previousUrls])
}

function mergeBrowserNavigationHistory(
  previousWorkspace: PersistedSessionWorkspace,
  nextUrl: string | undefined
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
  try {
    const raw = window.localStorage.getItem(SESSION_WORKSPACE_STORAGE_KEY)

    if (!raw) {
      return {}
    }

    const parsed = JSON.parse(raw) as Record<string, Partial<PersistedSessionWorkspace>>
    const entries = Object.entries(parsed).map(([sessionId, workspace]) => {
      const browserSiteUrl =
        typeof workspace?.browserSiteUrl === 'string'
          ? (<T,>(value: T) => (isPresent(value) ? value : null))(normalizeBrowserDisplayUrl(workspace.browserSiteUrl))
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
  } catch (error) {
    log.warn('会话工作区快照读取失败', { error })
    return {}
  }
}

function persistWorkspaceMap(workspaceMap: Record<string, PersistedSessionWorkspace>): void {
  try {
    window.localStorage.setItem(SESSION_WORKSPACE_STORAGE_KEY, JSON.stringify(workspaceMap))
  } catch (error) {
    log.warn('会话工作区快照写入失败', { error })
  }
}

export function loadPersistedSessionWorkspace(sessionId: string): PersistedSessionWorkspace {
  return loadPersistedWorkspaceMap()[sessionId] ?? EmptyPersistedSessionWorkspace
}

export function hasPersistedSessionWorkspace(sessionId: string): boolean {
  const workspace = loadPersistedSessionWorkspace(sessionId)
  return (
    workspace.roots.length > 0 ||
    workspace.activeRoot != null ||
    workspace.browserSiteUrl != null ||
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
  navigationHistory?: LooseOptional<BrowserNavigationHistoryRestore>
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
    : mergeBrowserNavigationHistory(previousWorkspace, overview.browserSiteContext?.url)

  return {
    roots,
    activeRoot,
    browserSiteUrl: (<T,>(value: T) => (isPresent(value) ? value : null))(normalizeBrowserDisplayUrl(overview.browserSiteContext?.url)),
    browserSiteUrls: mergeBrowserSiteUrls(previousWorkspace.browserSiteUrls, overview.browserSiteContext?.url),
    browserNavigationHistory: browserNavigationHistory.entries,
    browserNavigationHistoryIndex: browserNavigationHistory.index,
  }
}

export function persistSessionWorkspace(sessionId: string, workspace: PersistedSessionWorkspace): void {
  const browserNavigationHistory = normalizeBrowserNavigationHistoryEntries(
    workspace.browserNavigationHistory
  )
  const normalizedWorkspace = {
    roots: normalizeWorkspaceRoots(workspace.roots),
    activeRoot: workspace.activeRoot?.trim() || null,
    browserSiteUrl: normalizeBrowserDisplayUrl(workspace.browserSiteUrl) || null,
    browserSiteUrls: normalizeBrowserSiteUrls(workspace.browserSiteUrls),
    browserNavigationHistory,
    browserNavigationHistoryIndex: normalizeBrowserNavigationHistoryIndex(
      workspace.browserNavigationHistoryIndex,
      browserNavigationHistory
    ),
  } satisfies PersistedSessionWorkspace

  if (
    !normalizedWorkspace.roots.length &&
    normalizedWorkspace.activeRoot == null &&
    normalizedWorkspace.browserSiteUrl == null &&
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
