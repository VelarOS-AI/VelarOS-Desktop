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
  | 'network'
  | 'memory'
  | 'console'
  | 'logs'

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
  moduleFilter: 'all',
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
      moduleFilter: parsed.moduleFilter ?? 'all',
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
  return state.collapsedSections[sectionId] ?? false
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

export function setDebugModuleFilter(moduleFilter: DebugModuleFilter): void {
  if (state.moduleFilter === moduleFilter) return
  setState({ moduleFilter })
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
  toggleWidthMode: () => void
  setWidthMode: (widthMode: DebugPanelWidthMode) => void
  setPanelWidthPx: (panelWidthPx: number) => void
  resetPanelWidthPx: () => void
  isSectionCollapsed: (sectionId: DebugModuleId) => boolean
  toggleSectionCollapsed: (sectionId: DebugModuleId) => void
  setModuleFilter: (moduleFilter: DebugModuleFilter) => void
  isModuleVisible: (sectionId: DebugModuleId) => boolean
} {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const isModuleVisible = useCallback(
    (sectionId: DebugModuleId): boolean =>
      snapshot.moduleFilter === 'all' || snapshot.moduleFilter === sectionId,
    [snapshot.moduleFilter]
  )

  return {
    widthMode: snapshot.widthMode,
    panelWidthPx: snapshot.panelWidthPx,
    moduleFilter: snapshot.moduleFilter,
    toggleWidthMode: toggleDebugPanelWidthMode,
    setWidthMode: setDebugPanelWidthMode,
    setPanelWidthPx: setDebugPanelWidthPx,
    resetPanelWidthPx: resetDebugPanelWidthPx,
    isSectionCollapsed: isDebugSectionCollapsed,
    toggleSectionCollapsed: toggleDebugSectionCollapsed,
    setModuleFilter: setDebugModuleFilter,
    isModuleVisible,
  }
}
