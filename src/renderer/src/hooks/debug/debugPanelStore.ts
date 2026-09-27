import { useCallback, useSyncExternalStore } from 'react'

import { isNumber, isString } from '@velaros-ai/core'

import { clampDebugPanelWidth, DEBUG_PANEL_DEFAULT_WIDTH_PX } from './debugPanelWidth'

export type DebugModuleId = 'turns' | 'overview' | 'stream' | 'ipc' | 'console' | 'logs'

const DEBUG_MODULE_IDS: DebugModuleId[] = ['turns', 'overview', 'stream', 'ipc', 'console', 'logs']

/**
 * 改版前的分区读回来落到现在的：原来默认的运行时落到现在默认的回合，模型请求并进回合，
 * 上下文并进概览，执行轨迹改叫流事件。
 */
const RetiredDebugModules: Readonly<Record<string, DebugModuleId>> = {
  runtime: 'turns',
  context: 'overview',
  prompt: 'turns',
  trace: 'stream',
}

function isDebugModuleId(value: unknown): value is DebugModuleId {
  return isString(value) && DEBUG_MODULE_IDS.includes(value as DebugModuleId)
}

interface DebugPanelStoreState {
  panelWidthPx: number
  activeModule: DebugModuleId
}

const STORAGE_KEY = 'velaros.debugPanel.ui.v1'
const DEFAULT_DEBUG_PANEL_SCOPE_KEY = 'global'

interface DebugPanelStoreScope {
  sessionId?: LooseOptional<string>
}

const defaultState: DebugPanelStoreState = {
  panelWidthPx: DEBUG_PANEL_DEFAULT_WIDTH_PX,
  activeModule: 'turns',
}

function normalizeDebugPanelScopeKey(scope: DebugPanelStoreScope): string {
  return scope.sessionId?.trim() || DEFAULT_DEBUG_PANEL_SCOPE_KEY
}

function getScopedStorageKey(scopeKey: string): string {
  return scopeKey === DEFAULT_DEBUG_PANEL_SCOPE_KEY ? STORAGE_KEY : `${STORAGE_KEY}:${scopeKey}`
}

/** 存的键是 `moduleFilter`；改版前的分区按 RetiredDebugModules 换过来，更早下线的（执行图、工具、后端请求）退到默认分区。 */
function readStoredState(scopeKey: string): DebugPanelStoreState {
  try {
    const raw = sessionStorage.getItem(getScopedStorageKey(scopeKey))
    if (!raw) return { ...defaultState }

    const parsed = JSON.parse(raw) as { panelWidthPx?: unknown; moduleFilter?: unknown }
    return {
      panelWidthPx: isNumber(parsed.panelWidthPx)
        ? clampDebugPanelWidth(parsed.panelWidthPx)
        : DEBUG_PANEL_DEFAULT_WIDTH_PX,
      activeModule: isDebugModuleId(parsed.moduleFilter)
        ? parsed.moduleFilter
        : (isString(parsed.moduleFilter) && RetiredDebugModules[parsed.moduleFilter]) ||
          defaultState.activeModule,
    }
  } catch {
    // arch-guard:silent-catch-ok sessionStorage 状态损坏退回默认面板状态
    return { ...defaultState }
  }
}

function writeStoredState(scopeKey: string, next: DebugPanelStoreState): void {
  try {
    sessionStorage.setItem(
      getScopedStorageKey(scopeKey),
      JSON.stringify({ panelWidthPx: next.panelWidthPx, moduleFilter: next.activeModule })
    )
  } catch {
    // arch-guard:silent-catch-ok 测试或受限环境里 sessionStorage 可能不可用。
  }
}

const states = new Map<string, DebugPanelStoreState>()
const listeners = new Set<() => void>()

function getState(scopeKey: string): DebugPanelStoreState {
  const cached = states.get(scopeKey)
  if (cached) return cached

  const next = readStoredState(scopeKey)
  states.set(scopeKey, next)
  return next
}

function setState(scopeKey: string, partial: Partial<DebugPanelStoreState>): void {
  const current = getState(scopeKey)
  const next = { ...current, ...partial }
  if (next.panelWidthPx === current.panelWidthPx && next.activeModule === current.activeModule)
    return
  states.set(scopeKey, next)
  writeStoredState(scopeKey, next)
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getDebugPanelWidthCssValue(panelWidthPx: number): string {
  return `${clampDebugPanelWidth(panelWidthPx)}px`
}

/** 调试面板的宽度与当前分区，按会话分开记在 sessionStorage。 */
export function useDebugPanelStore(scope: DebugPanelStoreScope): {
  panelWidthPx: number
  activeModule: DebugModuleId
  setPanelWidthPx: (panelWidthPx: number) => void
  resetPanelWidthPx: () => void
  setActiveModule: (moduleId: DebugModuleId) => void
} {
  const scopeKey = normalizeDebugPanelScopeKey(scope)
  const getSnapshot = useCallback(() => getState(scopeKey), [scopeKey])
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const setPanelWidthPx = useCallback(
    (panelWidthPx: number): void =>
      setState(scopeKey, { panelWidthPx: clampDebugPanelWidth(panelWidthPx) }),
    [scopeKey]
  )
  const resetPanelWidthPx = useCallback(
    () => setState(scopeKey, { panelWidthPx: DEBUG_PANEL_DEFAULT_WIDTH_PX }),
    [scopeKey]
  )
  const setActiveModule = useCallback(
    (moduleId: DebugModuleId): void => setState(scopeKey, { activeModule: moduleId }),
    [scopeKey]
  )

  return {
    panelWidthPx: snapshot.panelWidthPx,
    activeModule: snapshot.activeModule,
    setPanelWidthPx,
    resetPanelWidthPx,
    setActiveModule,
  }
}
