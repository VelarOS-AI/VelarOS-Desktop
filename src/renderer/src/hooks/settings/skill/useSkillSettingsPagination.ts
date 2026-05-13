import { useEffect, useState } from 'react'

export interface UseSkillSettingsPaginationReturn {
  page: number
  pageSize: number
  setPage: (page: number) => void
  setPageSize: (size: number) => void
}

/** Keeps table page in range when the filtered row count or page size changes; resets to page 1 when `filterResetKey` changes. */
export function useSkillSettingsPagination(
  filterResetKey: string,
  filteredItemCount: number
): UseSkillSettingsPaginationReturn {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  useEffect(() => {
    setPage(1)
  }, [filterResetKey])

  useEffect(() => {
    const pages = Math.max(1, Math.ceil(filteredItemCount / pageSize))
    setPage((previous) => Math.min(previous, pages))
  }, [filteredItemCount, pageSize])

  return {
    page,
    pageSize,
    setPage,
    setPageSize,
  }
}
