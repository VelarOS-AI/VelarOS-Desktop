import { useEffect, useMemo, useRef } from 'react'

import { useLatest } from '@hooks/generic'
import type { WorkbenchEditorCursorSnapshot } from '@/features/workbench/hooks/useWorkbenchEditorNavigationState'
import {
  saveWorkbenchProjectSessionSnapshot,
  type PersistedWorkbenchEditorCursor,
} from '@/features/workbench/models/project/workbenchProjectSessionModel'
import type { WorkbenchOpenEditorTab } from '@/features/workbench/types/workbenchTypes'

const SAVE_DEBOUNCE_MS = 450

interface UseWorkbenchProjectSessionPersistenceOptions {
  projectId: Nullable<string>
  expandedPaths: ReadonlySet<string>
  selectedEntryPath: Nullable<string>
  openTabs: readonly WorkbenchOpenEditorTab[]
  selectedFilePath: Nullable<string>
  cursorPosition: WorkbenchEditorCursorSnapshot
  cursorByPathRef?: React.MutableRefObject<Record<string, PersistedWorkbenchEditorCursor>>
}

export function useWorkbenchProjectSessionPersistence({
  projectId,
  expandedPaths,
  selectedEntryPath,
  openTabs,
  selectedFilePath,
  cursorPosition,
  cursorByPathRef: externalCursorByPathRef,
}: UseWorkbenchProjectSessionPersistenceOptions): void {
  const internalCursorByPathRef = useRef<Record<string, PersistedWorkbenchEditorCursor>>({})
  const cursorByPathRef = externalCursorByPathRef ?? internalCursorByPathRef
  const snapshotRef = useLatest({
    projectId,
    expandedPaths,
    selectedEntryPath,
    openTabs,
    selectedFilePath,
    cursorPosition,
  })

  const expandedPathList = useMemo(
    () => [...expandedPaths].sort((left, right) => left.localeCompare(right)),
    [expandedPaths]
  )
  const openTabPaths = useMemo(() => openTabs.map((tab) => tab.path), [openTabs])

  useEffect(() => {
    if (!selectedFilePath) return

    cursorByPathRef.current[selectedFilePath] = {
      line: cursorPosition.line,
      column: cursorPosition.column,
    }
  }, [cursorPosition.column, cursorPosition.line, selectedFilePath])

  useEffect(() => {
    if (!projectId) return undefined

    const timer = setTimeout(() => {
      const snapshot = snapshotRef.current
      if (!snapshot.projectId) return

      saveWorkbenchProjectSessionSnapshot(snapshot.projectId, {
        expandedPaths: snapshot.expandedPaths,
        selectedEntryPath: snapshot.selectedEntryPath,
        openTabPaths: snapshot.openTabs.map((tab) => tab.path),
        selectedFilePath: snapshot.selectedFilePath,
        cursorByPath: cursorByPathRef.current,
      })
    }, SAVE_DEBOUNCE_MS)

    return () => clearTimeout(timer)
  }, [
    expandedPathList,
    openTabPaths,
    projectId,
    selectedEntryPath,
    selectedFilePath,
    cursorPosition.column,
    cursorPosition.line,
    snapshotRef,
  ])
}

export function flushWorkbenchProjectSessionPersistence(
  options: UseWorkbenchProjectSessionPersistenceOptions,
  cursorByPath: Record<string, PersistedWorkbenchEditorCursor>
): void {
  if (!options.projectId) return

  saveWorkbenchProjectSessionSnapshot(options.projectId, {
    expandedPaths: options.expandedPaths,
    selectedEntryPath: options.selectedEntryPath,
    openTabPaths: options.openTabs.map((tab) => tab.path),
    selectedFilePath: options.selectedFilePath,
    cursorByPath,
  })
}
