import type { Dispatch, SetStateAction } from 'react'

import type {
  MemoryArchiveVisibilityFilter,
  MemoryFilterKind,
  MemoryListItem,
} from '@components/business/memory'
import { useMemorySettingsPagination } from '@hooks/settings/memory/useMemorySettingsPagination'
import {
  type MemorySettingsSelection,
  useMemorySettingsSelectionBatch,
} from '@hooks/settings/memory/useMemorySettingsSelectionBatch'

export interface UseMemorySettingsTableOptions {
  query: string
  kindFilter: MemoryFilterKind
  archiveVisibility: MemoryArchiveVisibilityFilter
  memories: MemoryListItem[]
  batchArchive: (ids: string[]) => Promise<void>
  batchRestore: (ids: string[]) => Promise<void>
  batchReindex: (ids: string[]) => Promise<void>
  batchDeleteMemories: (ids: string[]) => Promise<void>
}

export interface UseMemorySettingsTableReturn {
  memoryListPage: number
  memoryListPageSize: number
  setMemoryListPage: Dispatch<SetStateAction<number>>
  setMemoryListPageSize: Dispatch<SetStateAction<number>>
  selectedRowKeys: string[]
  handleRowSelectionChange: (keys: string[]) => void
  selection: MemorySettingsSelection
  clearRowSelection: () => void
  runBatchArchive: () => Promise<void>
  runBatchRestore: () => Promise<void>
  runBatchReindex: () => Promise<void>
  batchDeleteOpen: boolean
  setBatchDeleteOpen: Dispatch<SetStateAction<boolean>>
  openBatchDeleteDialog: () => void
  confirmBatchDelete: () => Promise<void>
}

export function useMemorySettingsTable({
  query,
  kindFilter,
  archiveVisibility,
  memories,
  batchArchive,
  batchRestore,
  batchReindex,
  batchDeleteMemories,
}: UseMemorySettingsTableOptions): UseMemorySettingsTableReturn {
  const {
    selection,
    selectedRowKeys,
    handleRowSelectionChange,
    clearRowSelection,
    runBatchArchive,
    runBatchRestore,
    runBatchReindex,
    batchDeleteOpen,
    setBatchDeleteOpen,
    openBatchDeleteDialog,
    confirmBatchDelete,
  } = useMemorySettingsSelectionBatch({
    memories,
    batchArchive,
    batchRestore,
    batchReindex,
    batchDeleteMemories,
  })

  const {
    memoryListPage,
    memoryListPageSize,
    setMemoryListPage,
    setMemoryListPageSize,
  } = useMemorySettingsPagination({
    query,
    kindFilter,
    archiveVisibility,
    memoriesLength: memories.length,
    onFilterAxesChanged: clearRowSelection,
  })

  return {
    memoryListPage,
    memoryListPageSize,
    setMemoryListPage,
    setMemoryListPageSize,
    selectedRowKeys,
    handleRowSelectionChange,
    selection,
    clearRowSelection,
    runBatchArchive,
    runBatchRestore,
    runBatchReindex,
    batchDeleteOpen,
    setBatchDeleteOpen,
    openBatchDeleteDialog,
    confirmBatchDelete,
  }
}
