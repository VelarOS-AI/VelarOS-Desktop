import { useCallback, useSyncExternalStore } from 'react'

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
  return typeof value === 'string' && DEBUG_MODULE_IDS.includes(value as DebugModuleId)
}

/** @deprecated Legacy tab id before IPC / backend requests split. */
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

const defaultState: DebugPanelStoreState = {
  widthMode: 'normal',
  panelWidthPx: DEBUG_PANEL_DEFAULT_WIDTH_PX,
  collapsedSections: {},
  moduleFilter: 'runtime',
}

function resolvePanelWidthPx(parsed: Partial<DebugPanelStoreState>): number {
  if (isNumber(parsed.panelWidthPx)) {
    return clampDebugPanelWidth(parsed.panelWidthPx)
  }

  return parsed.widthMode === 'expanded' ? 560 : DEBUG_PANEL_DEFAULT_WIDTH_PX
}

function readStoredState(): DebugPanelStoreState {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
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

function writeStoredState(next: DebugPanelStoreState): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // sessionStorage may be unavailable in tests.
  }
}

let state: DebugPanelStoreState = readStoredState()
const listeners = new Set<() => void>()

function emit(): void {
  listeners.forEach((listener) => listener())
}

function setState(partial: Partial<DebugPanelStoreState>): void {
  state = { ...state, ...partial }
  writeStoredState(state)
  emit()
}

export function getDebugPanelWidthPx(): number {
  return state.panelWidthPx
}

export function getDebugPanelWidthCssValue(panelWidthPx: number = state.panelWidthPx): string {
  return `${clampDebugPanelWidth(panelWidthPx)}px`
}

export function setDebugPanelWidthPx(panelWidthPx: number): void {
  const nextWidth = clampDebugPanelWidth(panelWidthPx)
  if (state.panelWidthPx === nextWidth) return

  setState({
    panelWidthPx: nextWidth,
    widthMode: nextWidth >= DEBUG_PANEL_EXPANDED_THRESHOLD_PX ? 'expanded' : 'normal',
  })
}

export function toggleDebugPanelWidthMode(): void {
  setDebugPanelWidthPx(state.widthMode === 'normal' ? 560 : DEBUG_PANEL_DEFAULT_WIDTH_PX)
}

export function setDebugPanelWidthMode(widthMode: DebugPanelWidthMode): void {
  setDebugPanelWidthPx(widthMode === 'expanded' ? 560 : DEBUG_PANEL_DEFAULT_WIDTH_PX)
}

export function resetDebugPanelWidthPx(): void {
  setDebugPanelWidthPx(DEBUG_PANEL_DEFAULT_WIDTH_PX)
}

export function isDebugSectionCollapsed(sectionId: DebugModuleId): boolean {
  return state.collapsedSections[sectionId] ?? true
}

export function toggleDebugSectionCollapsed(sectionId: DebugModuleId): void {
  const collapsed = !(state.collapsedSections[sectionId] ?? false)
  setState({
    collapsedSections: {
      ...state.collapsedSections,
      [sectionId]: collapsed,
    },
  })
}

export function normalizeDebugModuleFilter(moduleFilter: unknown): DebugModuleFilter {
  if (moduleFilter === 'all') return 'all'
  if (typeof moduleFilter === 'string' && moduleFilter in LEGACY_DEBUG_MODULE_ALIASES) {
    return LEGACY_DEBUG_MODULE_ALIASES[moduleFilter]!
  }
  if (isDebugModuleId(moduleFilter)) return moduleFilter
  return 'runtime'
}

export function resolveDebugActiveModule(moduleFilter: DebugModuleFilter): DebugModuleId {
  return moduleFilter === 'all' ? 'runtime' : moduleFilter
}

export function setDebugActiveModule(moduleId: DebugModuleId): void {
  if (state.moduleFilter === moduleId) return
  setState({ moduleFilter: moduleId })
}

export function setDebugModuleFilter(moduleFilter: DebugModuleFilter): void {
  setDebugActiveModule(resolveDebugActiveModule(normalizeDebugModuleFilter(moduleFilter)))
}

export function resetDebugPanelStore(): void {
  state = { ...defaultState }
  writeStoredState(state)
  emit()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): DebugPanelStoreState {
  return state
}

export function useDebugPanelStore(): {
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
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const activeModule = resolveDebugActiveModule(snapshot.moduleFilter)

  const isModuleVisible = useCallback(
    (sectionId: DebugModuleId): boolean => activeModule === sectionId,
    [activeModule]
  )

  return {
    widthMode: snapshot.widthMode,
    panelWidthPx: snapshot.panelWidthPx,
    moduleFilter: snapshot.moduleFilter,
    activeModule,
    toggleWidthMode: toggleDebugPanelWidthMode,
    setWidthMode: setDebugPanelWidthMode,
    setPanelWidthPx: setDebugPanelWidthPx,
    resetPanelWidthPx: resetDebugPanelWidthPx,
    isSectionCollapsed: isDebugSectionCollapsed,
    toggleSectionCollapsed: toggleDebugSectionCollapsed,
    setModuleFilter: setDebugModuleFilter,
    setActiveModule: setDebugActiveModule,
    isModuleVisible,
  }
}
