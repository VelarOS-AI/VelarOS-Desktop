import { useMemo } from 'react'

import type { MemoryRecord } from '@velaros/core/types'

import { useMemorySettings } from '@hooks/settings/memory/useMemorySettings'
import type { MemoryGraphMemoryActions } from '@/features/memory/graph'
import { useI18n } from '@/i18n'

interface UseMemoryPageModelOptions {
  sourceSessionIds?: readonly string[]
  strictSessionScope?: boolean
}

function memorySourceSessionId(memory: MemoryRecord): string {
  const metadata = memory.metadata as Record<string, unknown>
  const sourceSessionId = metadata.sourceSessionId
  if (isNonBlankString(sourceSessionId)) return sourceSessionId.trim()

  return trimmedStringOrEmpty(metadata.sessionId)
}

export function useMemoryPageModel({
  sourceSessionIds,
  strictSessionScope = false,
}: UseMemoryPageModelOptions = {}) {
  const { t } = useI18n()
  const strictSessionIdSet = useMemo(
    () => new Set((sourceSessionIds ?? []).map((id) => id.trim()).filter((id) => !!id)),
    [sourceSessionIds]
  )
  const vm = useMemorySettings({
    inspectOnSelect: false,
    hideKindFilter: true,
    emptyLabel: t('memoryPage.graphEmpty'),
    folderSessionIds: sourceSessionIds,
    memoryFilter: strictSessionScope
      ? (memory) => strictSessionIdSet.has(memorySourceSessionId(memory))
      : undefined,
  })

  const refresh = vm.refresh
  const graphMemories = vm.records.memories

  const memoryActions = useMemo<MemoryGraphMemoryActions>(
    () => ({
      submitting: vm.overview.submitting,
      onToggleArchive: (memory) => {
        void vm.actions.toggleArchive(memory).then(() => refresh())
      },
      onDelete: vm.actions.requestDelete,
    }),
    [refresh, vm.actions, vm.overview.submitting]
  )

  return {
    graphMemories,
    loading: vm.overview.loading,
    refresh,
    memoryActions,
    deleteTarget: vm.dialog.deleteTarget,
    deleteDialog: {
      submitting: vm.overview.submitting,
      confirm: vm.actions.deleteMemory,
      dismiss: () => vm.actions.setDeleteTarget(null),
    },
  }
}

export type MemoryPageModel = ReturnType<typeof useMemoryPageModel>
