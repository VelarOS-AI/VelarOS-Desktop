import { type Dispatch, type SetStateAction,useEffect, useState } from 'react'

import type {
  MemoryArchiveVisibilityFilter,
  MemoryFilterKind,
} from '@components/business/memory'

interface UseMemorySettingsPaginationParams {
  query: string
  kindFilter: MemoryFilterKind
  archiveVisibility: MemoryArchiveVisibilityFilter
  memoriesLength: number
  onFilterAxesChanged: () => void
}

export function useMemorySettingsPagination({
  query,
  kindFilter,
  archiveVisibility,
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
  }, [archiveVisibility, kindFilter, onFilterAxesChanged, query])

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
