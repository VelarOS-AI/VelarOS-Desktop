import { useCallback, useSyncExternalStore } from 'react'

import { isNumber, isString } from '@velaros/core'
import { createChatStreamScopeKey } from '@velaros/core/chat-stream'

import {
  clampDebugPanelWidth,
  DEBUG_PANEL_DEFAULT_WIDTH_PX,
  DEBUG_PANEL_EXPANDED_THRESHOLD_PX,
} from './debugPanelWidth'

export type DebugPanelWidthMode = 'normal' | 'expanded'

export type DebugModuleId =
  | 'runtime'
  | 'prompt'
  | 'execution'
  | 'context'
  | 'tools'
  | 'trace'
  | 'ipc'
  | 'requests'
  | 'memory'
  | 'console'
  | 'logs'

const DEBUG_MODULE_IDS: DebugModuleId[] = [
  'runtime',
  'prompt',
  'execution',
  'context',
  'tools',
  'trace',
  'ipc',
  'requests',
  'memory',
  'console',
  'logs',
]

function isDebugModuleId(value: unknown): value is DebugModuleId {
  return isString(value) && DEBUG_MODULE_IDS.includes(value as DebugModuleId)
}

/** @deprecated IPC / 后端请求拆分前的旧 tab id。 */
const LEGACY_DEBUG_MODULE_ALIASES: Record<string, DebugModuleId> = {
  network: 'requests',
}

export type DebugModuleFilter = 'all' | DebugModuleId

interface DebugPanelStoreState {
  widthMode: DebugPanelWidthMode
  panelWidthPx: number
  collapsedSections: Partial<Record<DebugModuleId, boolean>>
  moduleFilter: DebugModuleFilter
}

const STORAGE_KEY = 'velaros.debugPanel.ui.v1'
const DEFAULT_DEBUG_PANEL_SCOPE_KEY = 'global'

export interface DebugPanelStoreScope {
  sessionId?: LooseOptional<string>
  workspaceContextId?: LooseOptional<string>
}

type DebugPanelStoreScopeInput = LooseOptional<string | DebugPanelStoreScope>

const defaultState: DebugPanelStoreState = {
  widthMode: 'normal',
  panelWidthPx: DEBUG_PANEL_DEFAULT_WIDTH_PX,
  collapsedSections: {},
  moduleFilter: 'runtime',
}

function resolvePanelWidthPx(parsed: Partial<DebugPanelStoreState>): number {
  if (isNumber(parsed.panelWidthPx)) return clampDebugPanelWidth(parsed.panelWidthPx)

  return parsed.widthMode === 'expanded' ? 560 : DEBUG_PANEL_DEFAULT_WIDTH_PX
}

function optionalScopePart(value?: LooseOptional<string>): string | undefined {
  if (!value) return undefined
  return value
}

export function createDebugPanelScopeKey(
  sessionId?: LooseOptional<string>,
  workspaceContextId?: LooseOptional<string>
): string {
  const normalizedSessionId = sessionId?.trim()
  if (!normalizedSessionId) return DEFAULT_DEBUG_PANEL_SCOPE_KEY

  const normalizedWorkspaceContextId = workspaceContextId?.trim()
  return createChatStreamScopeKey(
    normalizedSessionId,
    optionalScopePart(normalizedWorkspaceContextId)
  )
}

function normalizeDebugPanelScopeKey(scope?: DebugPanelStoreScopeInput): string {
  if (!scope) return DEFAULT_DEBUG_PANEL_SCOPE_KEY
  if (isString(scope)) return scope.trim() || DEFAULT_DEBUG_PANEL_SCOPE_KEY

  return createDebugPanelScopeKey(scope.sessionId, scope.workspaceContextId)
}

function getScopedStorageKey(scopeKey: string): string {
  return scopeKey === DEFAULT_DEBUG_PANEL_SCOPE_KEY ? STORAGE_KEY : `${STORAGE_KEY}:${scopeKey}`
}

function readStoredState(scopeKey: string = DEFAULT_DEBUG_PANEL_SCOPE_KEY): DebugPanelStoreState {
  try {
    const raw = sessionStorage.getItem(getScopedStorageKey(scopeKey))
    if (!raw) return { ...defaultState }

    const parsed = JSON.parse(raw) as Partial<DebugPanelStoreState>
    const panelWidthPx = resolvePanelWidthPx(parsed)
    return {
      widthMode: panelWidthPx >= DEBUG_PANEL_EXPANDED_THRESHOLD_PX ? 'expanded' : 'normal',
      panelWidthPx,
      collapsedSections: parsed.collapsedSections ?? {},
      moduleFilter: normalizeDebugModuleFilter(parsed.moduleFilter ?? 'runtime'),
    }
  } catch {
    return { ...defaultState }
  }
}

function writeStoredState(scopeKey: string, next: DebugPanelStoreState): void {
  try {
    sessionStorage.setItem(getScopedStorageKey(scopeKey), JSON.stringify(next))
  } catch {
    // 测试或受限环境里 sessionStorage 可能不可用。
  }
}

const states = new Map<string, DebugPanelStoreState>()
const listeners = new Set<() => void>()

function emit(): void {
  listeners.forEach((listener) => listener())
}

function getState(scopeKey: string = DEFAULT_DEBUG_PANEL_SCOPE_KEY): DebugPanelStoreState {
  const cached = states.get(scopeKey)
  if (cached) return cached

  const next = readStoredState(scopeKey)
  states.set(scopeKey, next)
  return next
}

function setState(
  partial: Partial<DebugPanelStoreState>,
  scope?: DebugPanelStoreScopeInput
): void {
  const scopeKey = normalizeDebugPanelScopeKey(scope)
  const next = { ...getState(scopeKey), ...partial }
  states.set(scopeKey, next)
  writeStoredState(scopeKey, next)
  emit()
}

export function getDebugPanelWidthPx(scope?: DebugPanelStoreScopeInput): number {
  return getState(normalizeDebugPanelScopeKey(scope)).panelWidthPx
}

export function getDebugPanelWidthCssValue(panelWidthPx: number = getDebugPanelWidthPx()): string {
  return `${clampDebugPanelWidth(panelWidthPx)}px`
}

export function setDebugPanelWidthPx(
  panelWidthPx: number,
  scope?: DebugPanelStoreScopeInput
): void {
  const scopeKey = normalizeDebugPanelScopeKey(scope)
  const state = getState(scopeKey)
  const nextWidth = clampDebugPanelWidth(panelWidthPx)
  if (state.panelWidthPx === nextWidth) return

  setState({
    panelWidthPx: nextWidth,
    widthMode: nextWidth >= DEBUG_PANEL_EXPANDED_THRESHOLD_PX ? 'expanded' : 'normal',
  }, scopeKey)
}

export function toggleDebugPanelWidthMode(scope?: DebugPanelStoreScopeInput): void {
  const state = getState(normalizeDebugPanelScopeKey(scope))
  setDebugPanelWidthPx(state.widthMode === 'normal' ? 560 : DEBUG_PANEL_DEFAULT_WIDTH_PX, scope)
}

export function setDebugPanelWidthMode(
  widthMode: DebugPanelWidthMode,
  scope?: DebugPanelStoreScopeInput
): void {
  setDebugPanelWidthPx(widthMode === 'expanded' ? 560 : DEBUG_PANEL_DEFAULT_WIDTH_PX, scope)
}

export function resetDebugPanelWidthPx(scope?: DebugPanelStoreScopeInput): void {
  setDebugPanelWidthPx(DEBUG_PANEL_DEFAULT_WIDTH_PX, scope)
}

export function isDebugSectionCollapsed(
  sectionId: DebugModuleId,
  scope?: DebugPanelStoreScopeInput
): boolean {
  return getState(normalizeDebugPanelScopeKey(scope)).collapsedSections[sectionId] ?? true
}

export function toggleDebugSectionCollapsed(
  sectionId: DebugModuleId,
  scope?: DebugPanelStoreScopeInput
): void {
  const scopeKey = normalizeDebugPanelScopeKey(scope)
  const state = getState(scopeKey)
  const collapsed = !isDebugSectionCollapsed(sectionId, scopeKey)
  setState({
    collapsedSections: {
      ...state.collapsedSections,
      [sectionId]: collapsed,
    },
  }, scopeKey)
}

export function normalizeDebugModuleFilter(moduleFilter: unknown): DebugModuleFilter {
  if (moduleFilter === 'all') return 'all'
  if (isString(moduleFilter) && moduleFilter in LEGACY_DEBUG_MODULE_ALIASES)
    return LEGACY_DEBUG_MODULE_ALIASES[moduleFilter]!
  if (isDebugModuleId(moduleFilter)) return moduleFilter
  return 'runtime'
}

export function resolveDebugActiveModule(moduleFilter: DebugModuleFilter): DebugModuleId {
  return moduleFilter === 'all' ? 'runtime' : moduleFilter
}

export function setDebugActiveModule(
  moduleId: DebugModuleId,
  scope?: DebugPanelStoreScopeInput
): void {
  const scopeKey = normalizeDebugPanelScopeKey(scope)
  const state = getState(scopeKey)
  if (state.moduleFilter === moduleId) return
  setState({ moduleFilter: moduleId }, scopeKey)
}

export function setDebugModuleFilter(
  moduleFilter: DebugModuleFilter,
  scope?: DebugPanelStoreScopeInput
): void {
  setDebugActiveModule(resolveDebugActiveModule(normalizeDebugModuleFilter(moduleFilter)), scope)
}

export function resetDebugPanelStore(scope?: DebugPanelStoreScopeInput): void {
  const scopeKey = normalizeDebugPanelScopeKey(scope)
  states.set(scopeKey, { ...defaultState })
  writeStoredState(scopeKey, { ...defaultState })
  emit()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(scopeKey: string = DEFAULT_DEBUG_PANEL_SCOPE_KEY): DebugPanelStoreState {
  return getState(scopeKey)
}

export function useDebugPanelStore(scope?: DebugPanelStoreScopeInput): {
  widthMode: DebugPanelWidthMode
  panelWidthPx: number
  moduleFilter: DebugModuleFilter
  activeModule: DebugModuleId
  toggleWidthMode: () => void
  setWidthMode: (widthMode: DebugPanelWidthMode) => void
  setPanelWidthPx: (panelWidthPx: number) => void
  resetPanelWidthPx: () => void
  isSectionCollapsed: (sectionId: DebugModuleId) => boolean
  toggleSectionCollapsed: (sectionId: DebugModuleId) => void
  setModuleFilter: (moduleFilter: DebugModuleFilter) => void
  setActiveModule: (moduleId: DebugModuleId) => void
  isModuleVisible: (sectionId: DebugModuleId) => boolean
} {
  const scopeKey = normalizeDebugPanelScopeKey(scope)
  const getScopedSnapshot = useCallback(() => getSnapshot(scopeKey), [scopeKey])
  const snapshot = useSyncExternalStore(subscribe, getScopedSnapshot, getScopedSnapshot)

  const activeModule = resolveDebugActiveModule(snapshot.moduleFilter)

  const isModuleVisible = useCallback(
    (sectionId: DebugModuleId): boolean => activeModule === sectionId,
    [activeModule]
  )
  const toggleWidthMode = useCallback(() => toggleDebugPanelWidthMode(scopeKey), [scopeKey])
  const setWidthMode = useCallback(
    (widthMode: DebugPanelWidthMode): void => setDebugPanelWidthMode(widthMode, scopeKey),
    [scopeKey]
  )
  const setPanelWidth = useCallback(
    (panelWidthPx: number): void => setDebugPanelWidthPx(panelWidthPx, scopeKey),
    [scopeKey]
  )
  const resetPanelWidth = useCallback(() => resetDebugPanelWidthPx(scopeKey), [scopeKey])
  const isSectionCollapsed = useCallback(
    (sectionId: DebugModuleId): boolean => isDebugSectionCollapsed(sectionId, scopeKey),
    [scopeKey]
  )
  const toggleSectionCollapsed = useCallback(
    (sectionId: DebugModuleId): void => toggleDebugSectionCollapsed(sectionId, scopeKey),
    [scopeKey]
  )
  const setModuleFilter = useCallback(
    (moduleFilter: DebugModuleFilter): void => setDebugModuleFilter(moduleFilter, scopeKey),
    [scopeKey]
  )
  const setActiveModule = useCallback(
    (moduleId: DebugModuleId): void => setDebugActiveModule(moduleId, scopeKey),
    [scopeKey]
  )

  return {
    widthMode: snapshot.widthMode,
    panelWidthPx: snapshot.panelWidthPx,
    moduleFilter: snapshot.moduleFilter,
    activeModule,
    toggleWidthMode,
    setWidthMode,
    setPanelWidthPx: setPanelWidth,
    resetPanelWidthPx: resetPanelWidth,
    isSectionCollapsed,
    toggleSectionCollapsed,
    setModuleFilter,
    setActiveModule,
    isModuleVisible,
  }
}
