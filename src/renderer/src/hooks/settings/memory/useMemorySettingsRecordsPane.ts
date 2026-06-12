import { createElement, useMemo } from 'react'

import type { AppLocale } from '@velaros/core/types'
import { Checkbox } from '@velaros/ui/primitives/forms/Checkbox'
import { type SelectOption } from '@velaros/ui/primitives/forms/Select'
import { type DataTablePaginationConfig, type DataTableSelectionHeaderApi } from '@velaros/ui/primitives/layout/DataTable'

import type {
  MemoryArchiveVisibilityFilter,
  MemoryFilterKind,
  MemoryListItem,
} from '@components/business/memory'
import { MemoryTableSelectionHeader } from '@components/business/memory'
import {
  createMemoryRecordListView,
  type MemoryRecordListView,
} from '@hooks/settings/memory/memorySettingsViewModels'
import type { UseMemorySettingsTableReturn } from '@hooks/settings/memory/useMemorySettingsTable'
import type { MessageKey } from '@/i18n'

interface UseMemorySettingsRecordsPaneParams {
  memories: MemoryListItem[]
  selectedId: Nullable<string>
  loading: boolean
  emptyLabel: string
  emptyDescription?: string
  locale: AppLocale
  t: (key: MessageKey, params?: Record<string, string | number>) => string
  onSelect: (id: string) => void
  kindFilter: MemoryFilterKind
  kindFilterOptions: Array<SelectOption<MemoryFilterKind>>
  submitting: boolean
  setKindFilter: (kind: MemoryFilterKind) => void
  archiveVisibility: MemoryArchiveVisibilityFilter
  archiveVisibilityOptions: Array<SelectOption<MemoryArchiveVisibilityFilter>>
  setArchiveVisibility: (value: MemoryArchiveVisibilityFilter) => void
  hideKindFilter?: boolean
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
  emptyLabel,
  emptyDescription,
  locale,
  t,
  onSelect,
  kindFilter,
  kindFilterOptions,
  submitting,
  setKindFilter,
  archiveVisibility,
  archiveVisibilityOptions,
  setArchiveVisibility,
  hideKindFilter = false,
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
      emptyLabel,
      emptyDescription,
      locale,
      t,
      onSelect,
    })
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
          renderSelectionHeader: hideKindFilter
            ? (api: DataTableSelectionHeaderApi) =>
                createElement(
                  'div',
                  {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: '100%',
                    },
                  },
                  createElement(Checkbox, {
                    size: 'sm',
                    checked: api.allPageSelected,
                    indeterminate: api.somePageSelected && !api.allPageSelected,
                    disabled: api.disabled,
                    'aria-label': api.selectAllAriaLabel ?? t('memory.tableSelectAllPage'),
                    onCheckedChange: () => {
                      api.togglePageSelection()
                    },
                  })
                )
            : (api: DataTableSelectionHeaderApi) =>
                createElement(MemoryTableSelectionHeader, {
                  api,
                  kindFilter,
                  kindOptions: kindFilterOptions,
                  archiveVisibility,
                  archiveVisibilityOptions,
                  loading,
                  submitting,
                  onKindChange: setKindFilter,
                  onArchiveVisibilityChange: setArchiveVisibility,
                }),
        },
      },
    }
  }, [
    memories,
    selectedId,
    loading,
    emptyLabel,
    emptyDescription,
    locale,
    t,
    onSelect,
    memoryListPage,
    memoryListPageSize,
    selectedRowKeys,
    handleRowSelectionChange,
    archiveVisibility,
    archiveVisibilityOptions,
    setArchiveVisibility,
    hideKindFilter,
    kindFilter,
    kindFilterOptions,
    submitting,
    setKindFilter,
    setMemoryListPage,
    setMemoryListPageSize,
  ])
}
