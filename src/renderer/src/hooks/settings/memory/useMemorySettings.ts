import { useCallback, useState } from 'react'
import { MemoryKinds } from '@shared/constants/storage'
import type { MemoryRecord } from '@shared/types'
import { useSystemConfig } from '@/hooks/app/provider/AppConfigProvider'
import type { MemoryOverviewPanelProps, MemoryRecordDetailProps } from '@/components/business/memory'
import { useI18n, type MessageKey } from '@/i18n'
import type {
  MemoryDraft,
  MemoryFeedback,
  MemoryFilterKind,
  MemorySummaryCard,
} from '@/components/business/memory'
import {
  DefaultMemoryFeedback,
  KIND_KEYS,
} from '@/components/business/memory'
import {
  createMemoryOverviewPanelProps,
  createMemoryRecordDetailProps,
  createMemoryRecordListView,
  type MemoryRecordListView,
} from '@/hooks/settings/memory/memorySettingsViewModels'
import { useMemorySettingsActions } from '@/hooks/settings/memory/useMemorySettingsActions'
import { useMemorySettingsData } from '@/hooks/settings/memory/useMemorySettingsData'

interface MemoryOption<TValue extends string> {
  value: TValue
  label: string
}

interface MemorySettingsOverview {
  loading: boolean
  submitting: boolean
  panel: MemoryOverviewPanelProps<MemoryFilterKind>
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
  setEditOpen: (open: boolean) => void
  setDeleteTarget: (memory: MemoryRecord | null) => void
  updateDraft: (patch: Partial<MemoryDraft>) => void
  saveDraft: () => Promise<void>
  deleteMemory: () => Promise<void>
}

interface UseMemorySettingsReturn {
  overview: MemorySettingsOverview
  list: MemoryRecordListView
  detail: MemoryRecordDetailProps
  dialog: MemorySettingsDialogState
  actions: MemorySettingsActions
}

export function useMemorySettings(): UseMemorySettingsReturn {
  const { locale, t } = useI18n()
  const { memory: memoryConfig, setMemoryConfig } = useSystemConfig()
  const [feedback, setFeedback] = useState<MemoryFeedback>(DefaultMemoryFeedback)
  const [policySaving, setPolicySaving] = useState(false)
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
  const setAutoMemoryEnabled = useCallback(
    (enabled: boolean): void => {
      setPolicySaving(true)
      void setMemoryConfig({ autoMemoryEnabled: enabled })
        .then((result) => {
          setPolicySaving(false)
          if (!result.ok) {
            setFeedback({
              tone: 'error',
              message: result.error.message,
            })
            return
          }

          setFeedback({
            tone: 'success',
            message: t(
              enabled ? 'memory.autoMemoryEnabledSuccess' : 'memory.autoMemoryDisabledSuccess'
            ),
          })
        })
        .catch((error: unknown) => {
          setPolicySaving(false)
          setFeedback({
            tone: 'error',
            message: error instanceof Error ? error.message : String(error),
          })
        })
    },
    [setMemoryConfig, setFeedback, t]
  )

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
  const overviewPanel = createMemoryOverviewPanelProps({
    query,
    kindFilter,
    includeArchived,
    loading,
    submitting,
    kindOptions,
    summaryCards,
    feedback,
    t,
    onQueryChange: setQuery,
    onKindFilterChange: setKindFilter,
    onIncludeArchivedChange: setIncludeArchived,
    autoMemory: {
      checked: memoryConfig.autoMemoryEnabled,
      saving: policySaving,
      onChange: setAutoMemoryEnabled,
    },
    onRefresh: refresh,
    onReindexBatch: reindexBatch,
    onCreate: openCreateDialog,
  })
  const list = createMemoryRecordListView({
    memories,
    selectedId,
    loading,
    emptyStateKey,
    locale,
    t,
    onSelect: setSelectedId,
  })
  const detail = createMemoryRecordDetailProps({
    memory: selectedMemory,
    submitting,
    t,
    onEdit: openEditDialog,
    onReindex: reindexSingleMemory,
    onToggleArchive: setArchived,
    onDelete: setDeleteTarget,
  })

  return {
    overview: {
      loading,
      submitting,
      panel: overviewPanel,
    },
    list,
    detail,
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
      setEditOpen,
      setDeleteTarget,
      updateDraft,
      saveDraft,
      deleteMemory,
    },
  }
}
