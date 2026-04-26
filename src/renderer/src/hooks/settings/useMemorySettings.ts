import { useCallback, useState } from 'react'
import { MemoryKinds, MemoryIndexStatuses } from '@shared/constants/storage'
import type {
  MemoryDiagnostics,
  MemoryRecord,
} from '@shared/types'
import { useI18n, type MessageKey } from '@/i18n'
import type {
  MemoryDraft,
  MemoryFeedback,
  MemoryFilterKind,
  MemoryListItem,
  MemorySummaryCard,
} from '@/components/settings/memory/MemorySettings.shared'
import {
  DefaultMemoryFeedback,
  KIND_KEYS,
} from '@/components/settings/memory/MemorySettings.shared'
import { useMemorySettingsActions } from './useMemorySettingsActions'
import { useMemorySettingsData } from './useMemorySettingsData'

interface MemoryOption<TValue extends string> {
  value: TValue
  label: string
}

interface MemorySettingsOverview {
  diagnostics: MemoryDiagnostics | null
  feedback: MemoryFeedback
  query: string
  kindFilter: MemoryFilterKind
  includeArchived: boolean
  loading: boolean
  submitting: boolean
  kindOptions: MemoryOption<MemoryFilterKind>[]
  summaryCards: MemorySummaryCard[]
}

interface MemorySettingsSelection {
  memories: MemoryListItem[]
  selectedMemory: MemoryListItem | null
  selectedId: string | null
  emptyStateKey: MessageKey
  shouldShowDetailBadges: boolean
}

interface MemorySettingsDialogState {
  editOpen: boolean
  deleteTarget: MemoryRecord | null
  draft: MemoryDraft
  draftKindOptions: MemoryOption<MemoryRecord['kind']>[]
  titleKey: MessageKey
  descriptionKey: MessageKey
  actionKey: MessageKey
}

interface MemorySettingsActions {
  setQuery: (value: string) => void
  setKindFilter: (value: MemoryFilterKind) => void
  setIncludeArchived: (value: boolean) => void
  setEditOpen: (open: boolean) => void
  setDeleteTarget: (memory: MemoryRecord | null) => void
  setSelectedId: (id: string | null) => void
  updateDraft: (patch: Partial<MemoryDraft>) => void
  openCreateDialog: () => void
  openEditDialog: (memory: MemoryRecord) => void
  refresh: () => Promise<void>
  saveDraft: () => Promise<void>
  setArchived: (memory: MemoryRecord, archived: boolean) => Promise<void>
  deleteMemory: () => Promise<void>
  reindexSingleMemory: (memory: MemoryRecord) => Promise<void>
  reindexBatch: () => Promise<void>
}

interface UseMemorySettingsReturn {
  overview: MemorySettingsOverview
  selection: MemorySettingsSelection
  dialog: MemorySettingsDialogState
  actions: MemorySettingsActions
}

export function useMemorySettings(): UseMemorySettingsReturn {
  const { t } = useI18n()
  const [feedback, setFeedback] = useState<MemoryFeedback>(DefaultMemoryFeedback)
  const reportLoadError = useCallback((message: string): void => {
    setFeedback({
      tone: 'error',
      message,
    })
  }, [])

  const {
    diagnostics,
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
    openCreateDialog,
    openEditDialog,
    saveDraft,
    setArchived,
    deleteMemory,
    reindexSingleMemory,
    reindexBatch,
  } = useMemorySettingsActions({
    selectedId,
    loadData,
    setFeedback,
    t,
  })

  const kindOptions = [
    { value: 'all' as const, label: t('memory.filterAll') },
    ...Object.values(MemoryKinds).map((kind) => ({
      value: kind,
      label: t(KIND_KEYS[kind]),
    })),
  ]

  const draftKindOptions = Object.values(MemoryKinds).map((kind) => ({
    value: kind,
    label: t(KIND_KEYS[kind]),
  }))

  const summaryCards: MemorySummaryCard[] = [
    { label: t('memory.totalMemories'), value: diagnostics?.totalMemories ?? 0 },
    { label: t('memory.archivedMemories'), value: diagnostics?.archivedMemories ?? 0 },
    {
      label: t('memory.issueMemories'),
      value: (diagnostics?.failedMemories ?? 0) + (diagnostics?.partialMemories ?? 0),
    },
  ]

  const emptyStateKey: MessageKey = query.trim().length
    ? 'memory.emptySearch'
    : 'memory.empty'
  const dialogTitleKey: MessageKey = draft.id
    ? 'memory.dialogEditTitle'
    : 'memory.dialogCreateTitle'
  const dialogDescriptionKey: MessageKey = draft.id
    ? 'memory.dialogEditDescription'
    : 'memory.dialogCreateDescription'
  const dialogActionKey: MessageKey = draft.id
    ? 'memory.saveEditAction'
    : 'memory.saveCreateAction'
  const shouldShowDetailBadges = !!selectedMemory && (
    selectedMemory.archived || selectedMemory.indexStatus !== MemoryIndexStatuses.READY
  )

  return {
    overview: {
      diagnostics,
      feedback,
      query,
      kindFilter,
      includeArchived,
      loading,
      submitting,
      kindOptions,
      summaryCards,
    },
    selection: {
      memories,
      selectedMemory,
      selectedId,
      emptyStateKey,
      shouldShowDetailBadges,
    },
    dialog: {
      editOpen,
      deleteTarget,
      draft,
      draftKindOptions,
      titleKey: dialogTitleKey,
      descriptionKey: dialogDescriptionKey,
      actionKey: dialogActionKey,
    },
    actions: {
      setQuery,
      setKindFilter,
      setIncludeArchived,
      setEditOpen,
      setDeleteTarget,
      setSelectedId,
      updateDraft,
      openCreateDialog,
      openEditDialog,
      refresh,
      saveDraft,
      setArchived,
      deleteMemory,
      reindexSingleMemory,
      reindexBatch,
    },
  }
}
