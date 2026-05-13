import { createElement, useMemo } from 'react'
import type { AppLocale } from '@shared/types'
import type { MemoryFilterKind, MemoryListItem } from '@components/business/memory'
import { MemoryTableSelectionHeader } from '@components/business/memory'
import type { UseMemorySettingsTableReturn } from '@hooks/settings/memory/useMemorySettingsTable'
import type { MessageKey } from '@/i18n'
import {
  createMemoryRecordListView,
  type MemoryRecordListView,
} from '@hooks/settings/memory/memorySettingsViewModels'
import type { DataTablePaginationConfig, DataTableSelectionHeaderApi, SelectOption } from '@velaros/ui-foundation'

interface UseMemorySettingsRecordsPaneParams {
  memories: MemoryListItem[]
  selectedId: string | null
  loading: boolean
  emptyStateKey: MessageKey
  locale: AppLocale
  t: (key: MessageKey, params?: Record<string, string | number>) => string
  onSelect: (id: string) => void
  kindFilter: MemoryFilterKind
  kindFilterOptions: SelectOption<MemoryFilterKind>[]
  submitting: boolean
  setKindFilter: (kind: MemoryFilterKind) => void
  table: Pick<
    UseMemorySettingsTableReturn,
    | 'memoryListPage'
    | 'memoryListPageSize'
    | 'setMemoryListPage'
    | 'setMemoryListPageSize'
    | 'selectedRowKeys'
    | 'handleRowSelectionChange'
  >
}

export function useMemorySettingsRecordsPane({
  memories,
  selectedId,
  loading,
  emptyStateKey,
  locale,
  t,
  onSelect,
  kindFilter,
  kindFilterOptions,
  submitting,
  setKindFilter,
  table,
}: UseMemorySettingsRecordsPaneParams): MemoryRecordListView {
  const {
    memoryListPage,
    memoryListPageSize,
    setMemoryListPage,
    setMemoryListPageSize,
    selectedRowKeys,
    handleRowSelectionChange,
  } = table

  return useMemo(() => {
    const base = createMemoryRecordListView({
      memories,
      selectedId,
      loading,
      emptyStateKey,
      locale,
      t,
      onSelect,
    })
    const total = memories.length
    const pageSize = memoryListPageSize
    const pagination: DataTablePaginationConfig = {
      page: memoryListPage,
      pageSize,
      onPageChange: setMemoryListPage,
      onPageSizeChange: (next) => {
        setMemoryListPageSize(next)
        setMemoryListPage(1)
      },
      pageSizeOptions: [10, 20, 50],
      summaryText: t('memory.paginationFooterTotal', { count: total }),
      previousPageLabel: t('common.paginationPrev'),
      nextPageLabel: t('common.paginationNext'),
      pageSizeLabel: t('common.paginationPageSize'),
    }
    return {
      ...base,
      records: {
        ...base.records,
        pagination,
        rowSelection: {
          selectedRowKeys,
          onChange: handleRowSelectionChange,
          selectAllAriaLabel: t('memory.tableSelectAllPage'),
          renderSelectionHeader: (api: DataTableSelectionHeaderApi) =>
            createElement(MemoryTableSelectionHeader, {
              api,
              kindFilter,
              kindOptions: kindFilterOptions,
              loading,
              submitting,
              onKindChange: setKindFilter,
            }),
        },
      },
    }
  }, [
    memories,
    selectedId,
    loading,
    emptyStateKey,
    locale,
    t,
    onSelect,
    memoryListPage,
    memoryListPageSize,
    selectedRowKeys,
    handleRowSelectionChange,
    kindFilter,
    kindFilterOptions,
    submitting,
    setKindFilter,
    setMemoryListPage,
    setMemoryListPageSize,
  ])
}
