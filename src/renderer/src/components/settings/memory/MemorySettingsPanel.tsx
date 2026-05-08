import type { ReactElement } from 'react'
import { MemoryOverviewPanel, MemoryRecordDetail, MemoryRecordList } from '@/components/business/memory'
import { ScrollArea, SettingsCard } from '@/components/ui'
import { useMemorySettings } from '@/hooks/settings/memory/useMemorySettings'
import { MemoryDeleteDialog } from './MemoryDeleteDialog'
import { MemoryEditDialog } from './MemoryEditDialog'
import styles from '@/styles/components/settings/memory/MemorySettingsPanel.module.css'

export function MemorySettingsPanel(): ReactElement {
  const { overview, list, detail, dialog, actions } = useMemorySettings()

  return (
    <>
      <MemoryOverviewPanel {...overview.panel} />

      <div className={styles.contentGrid}>
        <SettingsCard className={styles.listCard}>
          <div className={styles.cardHeader}>
            <p className={styles.cardTitle}>{list.title}</p>
            <span className={styles.cardMeta}>{list.meta}</span>
          </div>

          <ScrollArea className={styles.listScroll}>
            <MemoryRecordList {...list.records} />
          </ScrollArea>
        </SettingsCard>
        <MemoryRecordDetail {...detail} />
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
