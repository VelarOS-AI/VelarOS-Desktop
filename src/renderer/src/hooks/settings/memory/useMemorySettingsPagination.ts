import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import type { MemoryFilterKind } from '@components/business/memory'

interface UseMemorySettingsPaginationParams {
  query: string
  kindFilter: MemoryFilterKind
  includeArchived: boolean
  memoriesLength: number
  onFilterAxesChanged: () => void
}

export function useMemorySettingsPagination({
  query,
  kindFilter,
  includeArchived,
  memoriesLength,
  onFilterAxesChanged,
}: UseMemorySettingsPaginationParams): {
  memoryListPage: number
  memoryListPageSize: number
  setMemoryListPage: Dispatch<SetStateAction<number>>
  setMemoryListPageSize: Dispatch<SetStateAction<number>>
} {
  const [memoryListPage, setMemoryListPage] = useState(1)
  const [memoryListPageSize, setMemoryListPageSize] = useState(10)

  useEffect(() => {
    setMemoryListPage(1)
    onFilterAxesChanged()
  }, [query, kindFilter, includeArchived, onFilterAxesChanged])

  useEffect(() => {
    const pages = Math.max(1, Math.ceil(memoriesLength / memoryListPageSize))
    setMemoryListPage((previous) => Math.min(previous, pages))
  }, [memoriesLength, memoryListPageSize])

  return {
    memoryListPage,
    memoryListPageSize,
    setMemoryListPage,
    setMemoryListPageSize,
  }
}
