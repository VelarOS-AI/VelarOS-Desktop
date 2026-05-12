import { useCallback, useEffect, useMemo, useState, createElement } from 'react'
import { MemoryKinds } from '@shared/constants/storage'
import type { MemoryRecord } from '@shared/types'
import type {
  MemoryDraft,
  MemoryFeedback,
  MemoryFilterKind,
  MemoryListItem,
  MemoryRecordDetailProps,
} from '@/components/business/memory'
import { DefaultMemoryFeedback, KIND_KEYS, MemoryTableSelectionHeader } from '@/components/business/memory'
import { useI18n, type MessageKey } from '@/i18n'
import {
  createMemoryRecordDetailProps,
  createMemoryRecordListView,
  type MemoryRecordListView,
} from '@/hooks/settings/memory/memorySettingsViewModels'
import { useMemorySettingsActions } from '@/hooks/settings/memory/useMemorySettingsActions'
import { useMemorySettingsData } from '@/hooks/settings/memory/useMemorySettingsData'
import type { DataTablePaginationConfig, DataTableSelectionHeaderApi, SelectOption } from '@/components/ui'
interface MemoryOption<TValue extends string> {
  value: TValue
  label: string
}

interface MemorySettingsOverview {
  loading: boolean
  submitting: boolean
}

interface MemorySettingsDialogState {
  editOpen: boolean
  deleteTarget: MemoryRecord | null
  batchDeleteOpen: boolean
  draft: MemoryDraft
  draftKindOptions: MemoryOption<MemoryRecord['kind']>[]
  titleKey: MessageKey
  descriptionKey: MessageKey
  actionKey: MessageKey
}

interface MemorySettingsActions {
  setEditOpen: (open: boolean) => void
  setDeleteTarget: (memory: MemoryRecord | null) => void
  setInspectOpen: (open: boolean) => void
  setBatchDeleteOpen: (open: boolean) => void
  updateDraft: (patch: Partial<MemoryDraft>) => void
  saveDraft: () => Promise<void>
  deleteMemory: () => Promise<void>
  openEditForId: (id: string) => void
  clearRowSelection: () => void
  runBatchArchive: () => Promise<void>
  runBatchRestore: () => Promise<void>
  runBatchReindex: () => Promise<void>
  openBatchDeleteDialog: () => void
  confirmBatchDelete: () => Promise<void>
}

interface MemorySettingsSelection {
  keys: readonly string[]
  count: number
  memories: MemoryListItem[]
  canArchive: boolean
  canRestore: boolean
}

interface UseMemorySettingsReturn {
  overview: MemorySettingsOverview
  list: MemoryRecordListView
  detail: MemoryRecordDetailProps
  inspectOpen: boolean
  dialog: MemorySettingsDialogState
  selection: MemorySettingsSelection
  actions: MemorySettingsActions
  refresh: () => Promise<void>
  search: {
    query: string
    setQuery: (value: string) => void
  }
}

export function useMemorySettings(): UseMemorySettingsReturn {
  const { locale, t } = useI18n()
  const [feedback, setFeedback] = useState<MemoryFeedback>(DefaultMemoryFeedback)
  const [inspectOpen, setInspectOpen] = useState(false)
  const [memoryListPage, setMemoryListPage] = useState(1)
  const [memoryListPageSize, setMemoryListPageSize] = useState(10)
  const [selectedRowKeys, setSelectedRowKeys] = useState<string[]>([])
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false)
  const reportLoadError = useCallback((message: string): void => {
    setFeedback({
      tone: 'error',
      message,
    })
  }, [])

  const {
    memories,
    selectedMemory,
    selectedId,
    query,
    kindFilter,
    includeArchived,
    loading,
    setQuery,
    setKindFilter,
    setIncludeArchived,
    setSelectedId,
    loadData,
    refresh,
  } = useMemorySettingsData({
    onError: reportLoadError,
  })

  const {
    submitting,
    editOpen,
    deleteTarget,
    draft,
    setEditOpen,
    setDeleteTarget,
    updateDraft,
    openEditDialog,
    saveDraft,
    setArchived,
    deleteMemory,
    reindexSingleMemory,
    batchArchive,
    batchRestore,
    batchReindex,
    batchDeleteMemories,
  } = useMemorySettingsActions({
    selectedId,
    loadData,
    setFeedback,
    t,
  })

  useEffect(() => {
    setMemoryListPage(1)
    setSelectedRowKeys([])
  }, [query, kindFilter, includeArchived])

  useEffect(() => {
    const pages = Math.max(1, Math.ceil(memories.length / memoryListPageSize))
    setMemoryListPage((previous) => Math.min(previous, pages))
  }, [memories.length, memoryListPageSize])

  const selectAndInspect = useCallback(
    (id: string): void => {
      setSelectedId(id)
      setInspectOpen(true)
    },
    [setSelectedId],
  )

  const openEditForId = useCallback(
    (id: string): void => {
      const record = memories.find((memory) => memory.id === id)
      if (record) {
        setInspectOpen(false)
        openEditDialog(record)
      }
    },
    [memories, openEditDialog],
  )

  const handleRowSelectionChange = useCallback((keys: string[]) => {
    setSelectedRowKeys(keys)
  }, [])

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

  const clearRowSelection = useCallback((): void => {
    setSelectedRowKeys([])
  }, [])

  const runBatchArchive = useCallback(async (): Promise<void> => {
    if (!selectedRowKeys.length) {
      return
    }
    await batchArchive(selectedRowKeys)
    setSelectedRowKeys([])
  }, [batchArchive, selectedRowKeys])

  const runBatchRestore = useCallback(async (): Promise<void> => {
    if (!selectedRowKeys.length) {
      return
    }
    await batchRestore(selectedRowKeys)
    setSelectedRowKeys([])
  }, [batchRestore, selectedRowKeys])

  const runBatchReindex = useCallback(async (): Promise<void> => {
    if (!selectedRowKeys.length) {
      return
    }
    await batchReindex(selectedRowKeys)
    setSelectedRowKeys([])
  }, [batchReindex, selectedRowKeys])

  const openBatchDeleteDialog = useCallback((): void => {
    setBatchDeleteOpen(true)
  }, [])

  const confirmBatchDelete = useCallback(async (): Promise<void> => {
    if (!selectedRowKeys.length) {
      setBatchDeleteOpen(false)
      return
    }
    await batchDeleteMemories(selectedRowKeys)
    setSelectedRowKeys([])
    setBatchDeleteOpen(false)
  }, [batchDeleteMemories, selectedRowKeys])

  const draftKindOptions = Object.values(MemoryKinds).map((kind) => ({
    value: kind,
    label: t(KIND_KEYS[kind]),
  }))

  const kindFilterOptions = useMemo<SelectOption<MemoryFilterKind>[]>(
    () => [
      { value: 'all', label: t('memory.filterAll') },
      ...Object.values(MemoryKinds).map((kind) => ({
        value: kind,
        label: t(KIND_KEYS[kind]),
      })),
    ],
    [t],
  )

  const emptyStateKey: MessageKey = query.trim().length ? 'memory.emptySearch' : 'memory.empty'
  const dialogTitleKey: MessageKey = draft.id ? 'memory.dialogEditTitle' : 'memory.dialogCreateTitle'
  const dialogDescriptionKey: MessageKey = draft.id
    ? 'memory.dialogEditDescription'
    : 'memory.dialogCreateDescription'
  const dialogActionKey: MessageKey = draft.id ? 'memory.saveEditAction' : 'memory.saveCreateAction'

  const list = useMemo(() => {
    const base = createMemoryRecordListView({
      memories,
      selectedId,
      loading,
      emptyStateKey,
      locale,
      t,
      onSelect: selectAndInspect,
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
    selectAndInspect,
    memoryListPage,
    memoryListPageSize,
    selectedRowKeys,
    handleRowSelectionChange,
    kindFilter,
    kindFilterOptions,
    submitting,
    setKindFilter,
  ])

  const detail = createMemoryRecordDetailProps({
    memory: selectedMemory,
    submitting,
    t,
    onEdit: (memory) => {
      setInspectOpen(false)
      openEditDialog(memory)
    },
    onReindex: reindexSingleMemory,
    onToggleArchive: setArchived,
    onDelete: (memory) => {
      setInspectOpen(false)
      setDeleteTarget(memory)
    },
  })

  return {
    overview: {
      loading,
      submitting,
    },
    list,
    detail,
    inspectOpen,
    dialog: {
      editOpen,
      deleteTarget,
      batchDeleteOpen,
      draft,
      draftKindOptions,
      titleKey: dialogTitleKey,
      descriptionKey: dialogDescriptionKey,
      actionKey: dialogActionKey,
    },
    selection,
    actions: {
      setEditOpen,
      setDeleteTarget,
      setInspectOpen,
      setBatchDeleteOpen,
      updateDraft,
      saveDraft,
      deleteMemory,
      openEditForId,
      clearRowSelection,
      runBatchArchive,
      runBatchRestore,
      runBatchReindex,
      openBatchDeleteDialog,
      confirmBatchDelete,
    },
    refresh,
    search: {
      query,
      setQuery,
    },
  }
}
