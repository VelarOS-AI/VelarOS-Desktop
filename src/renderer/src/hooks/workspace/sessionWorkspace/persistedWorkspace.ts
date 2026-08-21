/**
 * 工作区状态 — 持久化层（renderer localStorage）
 *
 * 只负责：规范化后的 {@link PersistedSessionWorkspace} 读写、与 {@link DesktopSpaceOverview} 的投影（toPersisted）。
 * 不涉及主进程 IPC、也不派发 UI 事件；调用方在需要时自行组合 sessionSync / hydration。
 */
import { getBrowserSiteKey, normalizeBrowserDisplayUrl } from '@mods/browser/renderer/utils/browser/browserAddress.utils'
import type {
  BrowserNavigationHistoryEntry,
  BrowserNavigationHistoryRestore,
} from '@velaros-ai/browser/core/contracts'
import {
  isArray,
  isBlank,
  isEmpty,
  isNumber,
  isObject,
  isPresent,
  isString,
  Log,
  optionalWhen,
  toNullable,
} from '@velaros-ai/core'
import { readStringScalar } from '@velaros-ai/core/utils/unknownJsonRecord'
import { isProjectRootSource } from '@velaros-ai/project/contracts'

import type { DesktopSpaceOverview } from '@velaros/ipc'

import { createLocalStorageJsonStore } from '@utils/storage'

const log = Log.tag('session-workspace-persistence')

const SESSION_WORKSPACE_STORAGE_KEY = 'velaros-desktop.chat.session-workspaces.v1'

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
const persistedWorkspaceMapStore = createLocalStorageJsonStore<
  Record<string, Partial<PersistedSessionWorkspace>>
>({
  key: SESSION_WORKSPACE_STORAGE_KEY,
  fallback: {},
  normalize: (value) =>
    value && isObject(value) ? (value as Record<string, Partial<PersistedSessionWorkspace>>) : {},
  log,
  readErrorMessage: '工作区快照读取失败',
  writeErrorMessage: '工作区快照写入失败',
})

function normalizeProjectRoots(roots: string[]): string[] {
  return roots
    .map((root) => root.trim())
    .filter((root, index, allRoots) => !isBlank(root) && allRoots.indexOf(root) === index)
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
    const rawUrl = isString(entry) ? entry : entry.url
    const normalizedUrl = normalizeBrowserDisplayUrl(rawUrl)
    if (!normalizedUrl) {
      continue
    }

    const lastEntry = normalizedEntries[normalizedEntries.length - 1]
    if (lastEntry?.url === normalizedUrl) {
      continue
    }

    const title = isString(entry) ? null : entry.title
    const pageState = isString(entry) ? null : entry.pageState
    normalizedEntries.push({
      url: normalizedUrl,
      title: readStringScalar(title),
      pageState: isString(pageState) && pageState ? pageState : null,
    })
  }

  return normalizedEntries.slice(-MaxBrowserHistoryEntries)
}

function normalizeBrowserNavigationHistoryIndex(
  index: number | undefined,
  entries: BrowserNavigationHistoryEntry[]
): number {
  if (isEmpty(entries)) return -1

  if (!Number.isInteger(index)) return entries.length - 1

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
  if (!normalizedNextUrl) return normalizeBrowserSiteUrls(previousUrls)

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

  if (!normalizedNextUrl)
    return {
      entries: previousEntries,
      index: previousIndex,
    }

  if (previousIndex >= 0 && previousEntries[previousIndex]?.url === normalizedNextUrl)
    return {
      entries: previousEntries,
      index: previousIndex,
    }

  for (let index = previousEntries.length - 1; index >= 0; index -= 1) {
    if (previousEntries[index]?.url === normalizedNextUrl)
      return {
        entries: previousEntries,
        index,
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
  const parsed = persistedWorkspaceMapStore.read()
  try {
    const entries = Object.entries(parsed).map(([sessionId, workspace]) => {
      const browserSiteUrl = isString(workspace?.browserSiteUrl)
        ? toNullable(normalizeBrowserDisplayUrl(workspace.browserSiteUrl))
        : null
      const browserSiteUrls = normalizeBrowserSiteUrls([
        ...(isString(workspace?.browserSiteUrl) ? [workspace.browserSiteUrl] : []),
        ...(isArray(workspace?.browserSiteUrls) ? workspace.browserSiteUrls : []),
      ])
      const browserNavigationHistory = normalizeBrowserNavigationHistoryEntries(
        isArray(workspace?.browserNavigationHistory)
          ? workspace.browserNavigationHistory
          : getLegacyBrowserNavigationHistoryUrls(browserSiteUrl, browserSiteUrls)
      )

      return [
        sessionId,
        {
          roots: normalizeProjectRoots(isArray(workspace?.roots) ? workspace.roots : []),
          activeRoot: workspace?.activeRoot?.trim() || null,
          browserSiteUrl,
          browserSiteUrls,
          browserNavigationHistory,
          browserNavigationHistoryIndex: normalizeBrowserNavigationHistoryIndex(
            optionalWhen(
              isNumber(workspace?.browserNavigationHistoryIndex),
              workspace.browserNavigationHistoryIndex
            ),
            browserNavigationHistory
          ),
        } satisfies PersistedSessionWorkspace,
      ]
    })

    return Object.fromEntries(entries)
  } catch (error) {
    log.warn('工作区快照读取失败', { error })
    return {}
  }
}

function persistWorkspaceMap(workspaceMap: Record<string, PersistedSessionWorkspace>): void {
  persistedWorkspaceMapStore.write(workspaceMap)
}

export function loadPersistedSessionWorkspace(sessionId: string): PersistedSessionWorkspace {
  return loadPersistedWorkspaceMap()[sessionId] ?? EmptyPersistedSessionWorkspace
}

export function hasPersistedSessionWorkspace(sessionId: string): boolean {
  const workspace = loadPersistedSessionWorkspace(sessionId)
  return (
    !isEmpty(workspace.roots) ||
    isPresent(workspace.activeRoot) ||
    isPresent(workspace.browserSiteUrl) ||
    !isEmpty(workspace.browserSiteUrls) ||
    !isEmpty(workspace.browserNavigationHistory)
  )
}

export function clearPersistedSessionWorkspace(sessionId: string): void {
  const workspaceMap = loadPersistedWorkspaceMap()

  if (!workspaceMap[sessionId]) return

  delete workspaceMap[sessionId]
  persistWorkspaceMap(workspaceMap)
}

export function toPersistedSessionWorkspace(
  overview: DesktopSpaceOverview,
  previousWorkspace: PersistedSessionWorkspace = EmptyPersistedSessionWorkspace,
  navigationHistory?: LooseOptional<BrowserNavigationHistoryRestore>
): PersistedSessionWorkspace {
  const roots = normalizeProjectRoots(
    overview.projectRoots
      .filter((root) => isProjectRootSource(root.source))
      .map((root) => root.path)
  )
  const activeRoot =
    overview.activeProjectRoot && roots.includes(overview.activeProjectRoot)
      ? overview.activeProjectRoot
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
    browserSiteUrl: toNullable(normalizeBrowserDisplayUrl(overview.browserSiteContext?.url)),
    browserSiteUrls: mergeBrowserSiteUrls(
      previousWorkspace.browserSiteUrls,
      overview.browserSiteContext?.url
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
    roots: normalizeProjectRoots(workspace.roots),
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
    isEmpty(normalizedWorkspace.roots) &&
    !isPresent(normalizedWorkspace.activeRoot) &&
    !isPresent(normalizedWorkspace.browserSiteUrl) &&
    isEmpty(normalizedWorkspace.browserSiteUrls) &&
    isEmpty(normalizedWorkspace.browserNavigationHistory)
  ) {
    clearPersistedSessionWorkspace(sessionId)
    return
  }

  const workspaceMap = loadPersistedWorkspaceMap()
  workspaceMap[sessionId] = normalizedWorkspace
  persistWorkspaceMap(workspaceMap)
}
