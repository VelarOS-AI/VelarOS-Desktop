import { type ReactElement } from 'react'

import { MemoryDeleteDialog } from '@components/settings/memory/MemoryDeleteDialog'

import { MemoryGraph } from '@/features/memory/graph'
import type { MemoryPageModel } from '@/features/memory/hooks/useMemoryPageModel'

import styles from '@/styles/features/memory/MemoryPage.module.css'

export function MemoryPagePresentation({
  graphMemories,
  loading,
  refresh,
  memoryActions,
  deleteTarget,
  deleteDialog,
}: MemoryPageModel): ReactElement {
  return (
    <main className={styles.fullscreenRoot}>
      <MemoryGraph
        memories={graphMemories}
        loading={loading}
        memoryActions={memoryActions}
        onRefresh={() => {
          void refresh()
        }}
        onGraphDataChanged={() => {
          void refresh()
        }}
      />

      <MemoryDeleteDialog
        mode="single"
        open={!!deleteTarget}
        memoryTitle={deleteTarget?.title ?? ''}
        submitting={deleteDialog.submitting}
        onOpenChange={(open) => {
          if (!open) deleteDialog.dismiss()
        }}
        onConfirm={() => {
          void deleteDialog.confirm()
        }}
      />
    </main>
  )
}
