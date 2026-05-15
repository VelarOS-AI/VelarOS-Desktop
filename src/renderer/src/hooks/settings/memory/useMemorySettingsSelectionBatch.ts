import { type Dispatch, type SetStateAction,useMemo, useState } from 'react'

import type { MemoryListItem } from '@components/business/memory'
import { useMemoizedFn } from '@hooks/generic'

interface UseMemorySettingsSelectionBatchParams {
  memories: MemoryListItem[]
  batchArchive: (ids: string[]) => Promise<void>
  batchRestore: (ids: string[]) => Promise<void>
  batchReindex: (ids: string[]) => Promise<void>
  batchDeleteMemories: (ids: string[]) => Promise<void>
}

export interface MemorySettingsSelection {
  keys: readonly string[]
  count: number
  memories: MemoryListItem[]
  canArchive: boolean
  canRestore: boolean
}

export function useMemorySettingsSelectionBatch({
  memories,
  batchArchive,
  batchRestore,
  batchReindex,
  batchDeleteMemories,
}: UseMemorySettingsSelectionBatchParams): {
  selection: MemorySettingsSelection
  selectedRowKeys: string[]
  handleRowSelectionChange: (keys: string[]) => void
  clearRowSelection: () => void
  runBatchArchive: () => Promise<void>
  runBatchRestore: () => Promise<void>
  runBatchReindex: () => Promise<void>
  openBatchDeleteDialog: () => void
  confirmBatchDelete: () => Promise<void>
  setBatchDeleteOpen: Dispatch<SetStateAction<boolean>>
  batchDeleteOpen: boolean
} {
  const [selectedRowKeys, setSelectedRowKeys] = useState<string[]>([])
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false)

  const handleRowSelectionChange = useMemoizedFn((keys: string[]): void => {
    setSelectedRowKeys(keys)
  })

  const selection = useMemo((): MemorySettingsSelection => {
    const selectedMemories = memories.filter((memory) => selectedRowKeys.includes(memory.id))
    return {
      keys: selectedRowKeys,
      count: selectedRowKeys.length,
      memories: selectedMemories,
      canArchive: selectedMemories.some((memory) => !memory.archived),
      canRestore: selectedMemories.some((memory) => memory.archived),
    }
  }, [memories, selectedRowKeys])

  const clearRowSelection = useMemoizedFn((): void => {
    setSelectedRowKeys([])
  })

  const runBatchArchive = useMemoizedFn(async (): Promise<void> => {
    if (!selectedRowKeys.length) {
      return
    }
    await batchArchive(selectedRowKeys)
    setSelectedRowKeys([])
  })

  const runBatchRestore = useMemoizedFn(async (): Promise<void> => {
    if (!selectedRowKeys.length) {
      return
    }
    await batchRestore(selectedRowKeys)
    setSelectedRowKeys([])
  })

  const runBatchReindex = useMemoizedFn(async (): Promise<void> => {
    if (!selectedRowKeys.length) {
      return
    }
    await batchReindex(selectedRowKeys)
    setSelectedRowKeys([])
  })

  const openBatchDeleteDialog = useMemoizedFn((): void => {
    setBatchDeleteOpen(true)
  })

  const confirmBatchDelete = useMemoizedFn(async (): Promise<void> => {
    if (!selectedRowKeys.length) {
      setBatchDeleteOpen(false)
      return
    }
    await batchDeleteMemories(selectedRowKeys)
    setSelectedRowKeys([])
    setBatchDeleteOpen(false)
  })

  return {
    selection,
    selectedRowKeys,
    handleRowSelectionChange,
    clearRowSelection,
    runBatchArchive,
    runBatchRestore,
    runBatchReindex,
    openBatchDeleteDialog,
    confirmBatchDelete,
    setBatchDeleteOpen,
    batchDeleteOpen,
  }
}
