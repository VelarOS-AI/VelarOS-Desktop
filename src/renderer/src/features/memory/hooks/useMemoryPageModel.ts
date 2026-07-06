import { useMemo } from 'react'

import { useMemorySettings } from '@hooks/settings/memory/useMemorySettings'
import type { MemoryGraphMemoryActions } from '@/features/memory/graph'
import { useI18n } from '@/i18n'

export function useMemoryPageModel(folderSessionIds?: readonly string[]) {
  const { t } = useI18n()
  const vm = useMemorySettings({
    inspectOnSelect: false,
    hideKindFilter: true,
    emptyLabel: t('memoryPage.graphEmpty'),
    folderSessionIds,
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
