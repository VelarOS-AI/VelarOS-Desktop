import { useEffect, useMemo, useState } from 'react'

import { MemoryKinds } from '@velaros/core/constants/storage'
import type { MemoryRecord } from '@velaros/core/types'
import { type SelectOption } from '@velaros/ui/primitives/forms/Select'

import type {
  MemoryArchiveVisibilityFilter,
  MemoryDraft,
  MemoryFeedback,
  MemoryFilterKind,
  MemoryRecordDetailProps,
} from '@components/business/memory'
import { DefaultMemoryFeedback, KIND_KEYS } from '@components/business/memory'
import { useMemoizedFn } from '@hooks/generic'
import {
  createMemoryRecordDetailProps,
  type MemoryRecordListView,
} from '@hooks/settings/memory/memorySettingsViewModels'
import { useMemorySettingsActions } from '@hooks/settings/memory/useMemorySettingsActions'
import { useMemorySettingsData } from '@hooks/settings/memory/useMemorySettingsData'
import { useMemorySettingsRecordsPane } from '@hooks/settings/memory/useMemorySettingsRecordsPane'
import type { MemorySettingsSelection } from '@hooks/settings/memory/useMemorySettingsSelectionBatch'
import { useMemorySettingsTable } from '@hooks/settings/memory/useMemorySettingsTable'
import { useI18n } from '@/i18n'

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
  deleteTarget: Nullable<MemoryRecord>
  batchDeleteOpen: boolean
  draft: MemoryDraft
  draftKindOptions: Array<MemoryOption<MemoryRecord['kind']>>
  title: string
  description: string
  action: string
}

interface MemorySettingsActions {
  setEditOpen: (open: boolean) => void
  setDeleteTarget: (memory: Nullable<MemoryRecord>) => void
  setInspectOpen: (open: boolean) => void
  setBatchDeleteOpen: (open: boolean) => void
  updateDraft: (patch: Partial<MemoryDraft>) => void
  openCreateDialog: () => void
  saveDraft: () => Promise<void>
  deleteMemory: () => Promise<void>
  approveCandidate: (memory: MemoryRecord) => Promise<void>
  openEditForId: (id: string) => void
  clearRowSelection: () => void
  toggleArchive: (memory: MemoryRecord) => Promise<void>
  requestDelete: (memory: MemoryRecord) => void
  runBatchArchive: () => Promise<void>
  runBatchRestore: () => Promise<void>
  runBatchReindex: () => Promise<void>
  openBatchDeleteDialog: () => void
  confirmBatchDelete: () => Promise<void>
}

interface UseMemorySettingsOptions {
  inspectOnSelect?: boolean
  memoryFilter?: (memory: MemoryRecord) => boolean
  filterResetKey?: string
  emptyLabel?: string
  /** 隐藏漏斗筛选器，并将类型筛选固定为全部。 */
  hideKindFilter?: boolean
  /** 文件夹作用域：只取该成员会话集产出 + 全局的记忆。 */
  folderSessionIds?: readonly string[]
}

export interface UseMemorySettingsReturn {
  overview: MemorySettingsOverview
  list: MemoryRecordListView
  detail: MemoryRecordDetailProps
  inspectOpen: boolean
  dialog: MemorySettingsDialogState
  selection: MemorySettingsSelection
  actions: MemorySettingsActions
  refresh: () => Promise<void>
  records: {
    memories: MemoryRecord[]
    allMemories: MemoryRecord[]
    selectedMemory: Nullable<MemoryRecord>
    selectedId: Nullable<string>
    kindFilter: MemoryFilterKind
    archiveVisibility: MemoryArchiveVisibilityFilter
    setKindFilter: (value: MemoryFilterKind) => void
    setArchiveVisibility: (value: MemoryArchiveVisibilityFilter) => void
  }
  search: {
    query: string
    setQuery: (value: string) => void
  }
}

export function useMemorySettings({
  inspectOnSelect = true,
  memoryFilter,
  filterResetKey,
  emptyLabel,
  hideKindFilter = false,
  folderSessionIds,
}: UseMemorySettingsOptions = {}): UseMemorySettingsReturn {
  const { locale, t } = useI18n()
  const [, setFeedback] = useState<MemoryFeedback>(DefaultMemoryFeedback)
  const [inspectOpen, setInspectOpen] = useState(false)
  const reportLoadError = useMemoizedFn((message: string): void => {
    setFeedback({
      tone: 'error',
      message,
    })
  })

    const objectAssemblySource118 = useMemorySettingsData({
    onError: reportLoadError,
    folderSessionIds,
  })
  const { memories, selectedId, query, kindFilter, archiveVisibility, loading, setQuery, setKindFilter, setArchiveVisibility, setSelectedId } = objectAssemblySource118
  const { loadData, refresh } = objectAssemblySource118
  const kindFilteredMemories = useMemo(
    () =>
      kindFilter === 'all' ? memories : memories.filter((memory) => memory.kind === kindFilter),
    [kindFilter, memories]
  )
  const visibleMemories = useMemo(
    () => (memoryFilter ? kindFilteredMemories.filter(memoryFilter) : kindFilteredMemories),
    [kindFilteredMemories, memoryFilter]
  )
  const visibleSelectedMemory = toNullable(visibleMemories.find((memory) => memory.id === selectedId))
  const visibleSelectedId = (toNullable(visibleSelectedMemory?.id))

    const objectAssemblySource146 = useMemorySettingsActions({
    selectedId,
    loadData,
    setFeedback,
    t,
  })
  const { submitting, editOpen, deleteTarget, draft, setEditOpen, setDeleteTarget, updateDraft, openCreateDialog, openEditDialog, saveDraft } = objectAssemblySource146
  const { setArchived, approveCodingCandidate, deleteMemory, reindexSingleMemory, batchArchive, batchRestore, batchReindex, batchDeleteMemories } = objectAssemblySource146

    const objectAssemblySource172 = useMemorySettingsTable({
    query,
    kindFilter,
    archiveVisibility,
    memories: visibleMemories,
    batchArchive,
    batchRestore,
    batchReindex,
    batchDeleteMemories,
  })
  const { memoryListPage, memoryListPageSize, setMemoryListPage, setMemoryListPageSize, selectedRowKeys, handleRowSelectionChange, selection, clearRowSelection, runBatchArchive, runBatchRestore } = objectAssemblySource172
  const { runBatchReindex, batchDeleteOpen, setBatchDeleteOpen, openBatchDeleteDialog, confirmBatchDelete } = objectAssemblySource172

  useEffect(() => {
    if (selectedId && visibleMemories.some((memory) => memory.id === selectedId)) return

    setSelectedId((toNullable(visibleMemories[0]?.id)))
  }, [selectedId, setSelectedId, visibleMemories])

  useEffect(() => {
    if (!isPresent(filterResetKey)) return

    clearRowSelection()
  }, [clearRowSelection, filterResetKey])

  useEffect(() => {
    if (!hideKindFilter) return
    setKindFilter('all')
  }, [hideKindFilter, filterResetKey, setKindFilter])

  const selectAndInspect = useMemoizedFn((id: string): void => {
    setSelectedId(id)
    if (inspectOnSelect) {
      setInspectOpen(true)
    }
  })

  const openEditForId = useMemoizedFn((id: string): void => {
    const record = memories.find((memory) => memory.id === id)
    if (record) {
      setInspectOpen(false)
      openEditDialog(record)
    }
  })

  const toggleArchive = useMemoizedFn((memory: MemoryRecord): Promise<void> => setArchived(memory, !memory.archived))

  const requestDelete = useMemoizedFn((memory: MemoryRecord): void => {
    setDeleteTarget(memory)
  })

  const draftKindOptions = Object.values(MemoryKinds).map((kind) => ({
    value: kind,
    label: t(KIND_KEYS[kind]),
  }))

  const kindFilterOptions = useMemo<Array<SelectOption<MemoryFilterKind>>>(
    () => [
      { value: 'all', label: t('memory.filterAll') },
      ...Object.values(MemoryKinds).map((kind) => ({
        value: kind,
        label: t(KIND_KEYS[kind]),
      })),
    ],
    [t]
  )

  const archiveVisibilityOptions = useMemo<Array<SelectOption<MemoryArchiveVisibilityFilter>>>(
    () => [
      { value: 'active', label: t('memory.archiveFilterActive') },
      { value: 'all', label: t('memory.archiveFilterAll') },
      { value: 'archived', label: t('memory.archiveFilterArchivedOnly') },
    ],
    [t]
  )

  const list = useMemorySettingsRecordsPane({
    memories: visibleMemories,
    selectedId: visibleSelectedId,
    loading,
    emptyLabel: !query.trim().isEmpty ? t('memory.emptySearch') : (emptyLabel ?? t('memory.empty')),
    emptyDescription: optionalWhen(query.trim().isEmpty, t('memory.emptyDescription')),
    locale,
    t,
    onSelect: selectAndInspect,
    kindFilter,
    kindFilterOptions,
    submitting,
    setKindFilter,
    archiveVisibility,
    archiveVisibilityOptions,
    setArchiveVisibility,
    hideKindFilter,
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
    memory: visibleSelectedMemory,
    submitting,
    t,
    onEdit: (memory) => {
      setInspectOpen(false)
      openEditDialog(memory)
    },
    onReindex: reindexSingleMemory,
    onToggleArchive: setArchived,
    onApproveCandidate: approveCodingCandidate,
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
      title: t(draft.id ? 'memory.dialogEditTitle' : 'memory.dialogCreateTitle'),
      description: t(draft.id ? 'memory.dialogEditDescription' : 'memory.dialogCreateDescription'),
      action: t(draft.id ? 'memory.saveEditAction' : 'memory.saveCreateAction'),
    },
    selection,
    actions: {
      setEditOpen,
      setDeleteTarget,
      setInspectOpen,
      setBatchDeleteOpen,
      updateDraft,
      openCreateDialog,
      saveDraft,
      deleteMemory,
      approveCandidate: approveCodingCandidate,
      openEditForId,
      clearRowSelection,
      toggleArchive,
      requestDelete,
      runBatchArchive,
      runBatchRestore,
      runBatchReindex,
      openBatchDeleteDialog,
      confirmBatchDelete,
    },
    refresh,
    records: {
      memories: visibleMemories,
      allMemories: memories,
      selectedMemory: visibleSelectedMemory,
      selectedId: visibleSelectedId,
      kindFilter,
      archiveVisibility,
      setKindFilter,
      setArchiveVisibility,
    },
    search: {
      query,
      setQuery,
    },
  }
}
