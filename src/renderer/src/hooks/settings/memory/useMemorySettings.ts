import { useMemo, useState } from 'react'
import { useMemoizedFn } from '@hooks/generic'
import { MemoryKinds } from '@shared/constants/storage'
import type { MemoryRecord } from '@shared/types'
import type {
  MemoryDraft,
  MemoryFeedback,
  MemoryFilterKind,
  MemoryRecordDetailProps,
} from '@components/business/memory'
import { DefaultMemoryFeedback, KIND_KEYS } from '@components/business/memory'
import { useI18n, type MessageKey } from '@/i18n'
import {
  createMemoryRecordDetailProps,
  type MemoryRecordListView,
} from '@hooks/settings/memory/memorySettingsViewModels'
import { useMemorySettingsActions } from '@hooks/settings/memory/useMemorySettingsActions'
import { useMemorySettingsData } from '@hooks/settings/memory/useMemorySettingsData'
import { useMemorySettingsRecordsPane } from '@hooks/settings/memory/useMemorySettingsRecordsPane'
import { useMemorySettingsTable } from '@hooks/settings/memory/useMemorySettingsTable'
import type { MemorySettingsSelection } from '@hooks/settings/memory/useMemorySettingsSelectionBatch'
import type { SelectOption } from '@velaros/ui-foundation'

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
  const [, setFeedback] = useState<MemoryFeedback>(DefaultMemoryFeedback)
  const [inspectOpen, setInspectOpen] = useState(false)
  const reportLoadError = useMemoizedFn((message: string): void => {
    setFeedback({
      tone: 'error',
      message,
    })
  })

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

  const {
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
  } = useMemorySettingsTable({
    query,
    kindFilter,
    includeArchived,
    memories,
    batchArchive,
    batchRestore,
    batchReindex,
    batchDeleteMemories,
  })

  const selectAndInspect = useMemoizedFn((id: string): void => {
    setSelectedId(id)
    setInspectOpen(true)
  })

  const openEditForId = useMemoizedFn((id: string): void => {
    const record = memories.find((memory) => memory.id === id)
    if (record) {
      setInspectOpen(false)
      openEditDialog(record)
    }
  })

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

  const list = useMemorySettingsRecordsPane({
    memories,
    selectedId,
    loading,
    emptyStateKey,
    locale,
    t,
    onSelect: selectAndInspect,
    kindFilter,
    kindFilterOptions,
    submitting,
    setKindFilter,
    table: {
      memoryListPage,
      memoryListPageSize,
      setMemoryListPage,
      setMemoryListPageSize,
      selectedRowKeys,
      handleRowSelectionChange,
    },
  })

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
