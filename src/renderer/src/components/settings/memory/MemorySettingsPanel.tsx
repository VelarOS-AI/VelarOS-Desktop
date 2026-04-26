import React from 'react'
import { useMemorySettings } from '@/hooks/settings/useMemorySettings'
import { MemoryDeleteDialog } from './MemoryDeleteDialog'
import { MemoryEditDialog } from './MemoryEditDialog'
import { MemorySettingsDetailCard } from './MemorySettingsDetailCard'
import { MemorySettingsListCard } from './MemorySettingsListCard'
import { MemorySettingsSummary } from './MemorySettingsSummary'
import styles from '@/styles/MemorySettingsPanel.module.css'

export function MemorySettingsPanel(): React.ReactElement {
  const { overview, selection, dialog, actions } = useMemorySettings()

  return (
    <>
      <MemorySettingsSummary
        query={overview.query}
        kindFilter={overview.kindFilter}
        includeArchived={overview.includeArchived}
        loading={overview.loading}
        submitting={overview.submitting}
        kindOptions={overview.kindOptions}
        summaryCards={overview.summaryCards}
        feedback={overview.feedback}
        onQueryChange={actions.setQuery}
        onKindFilterChange={actions.setKindFilter}
        onIncludeArchivedChange={actions.setIncludeArchived}
        onRefresh={() => {
          void actions.refresh()
        }}
        onReindexBatch={() => {
          void actions.reindexBatch()
        }}
        onCreate={actions.openCreateDialog}
      />

      <div className={styles.contentGrid}>
        <MemorySettingsListCard
          memories={selection.memories}
          selectedId={selection.selectedId}
          loading={overview.loading}
          emptyStateKey={selection.emptyStateKey}
          onSelect={actions.setSelectedId}
        />
        <MemorySettingsDetailCard
          memory={selection.selectedMemory}
          submitting={overview.submitting}
          shouldShowDetailBadges={selection.shouldShowDetailBadges}
          onEdit={actions.openEditDialog}
          onReindex={(memory) => {
            void actions.reindexSingleMemory(memory)
          }}
          onToggleArchive={(memory, archived) => {
            void actions.setArchived(memory, archived)
          }}
          onDelete={actions.setDeleteTarget}
        />
      </div>

      <MemoryEditDialog
        open={dialog.editOpen}
        submitting={overview.submitting}
        draft={dialog.draft}
        draftKindOptions={dialog.draftKindOptions}
        dialogTitleKey={dialog.titleKey}
        dialogDescriptionKey={dialog.descriptionKey}
        dialogActionKey={dialog.actionKey}
        onOpenChange={actions.setEditOpen}
        onDraftChange={actions.updateDraft}
        onSave={() => {
          void actions.saveDraft()
        }}
      />
      <MemoryDeleteDialog
        open={!!dialog.deleteTarget}
        memoryTitle={dialog.deleteTarget?.title ?? ''}
        submitting={overview.submitting}
        onOpenChange={(open) => {
          if (!open) {
            actions.setDeleteTarget(null)
          }
        }}
        onConfirm={() => {
          void actions.deleteMemory()
        }}
      />
    </>
  )
}
