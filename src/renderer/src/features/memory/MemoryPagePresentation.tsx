import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Title } from '@velaros/ui/primitives/display/Title'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { type ReactElement } from 'react'
import {
  ArrowClockwiseIcon,
  DatabaseIcon,
  MagnifyingGlassIcon,
  SparkleIcon,
  XIcon,
} from '@phosphor-icons/react'

import { MemoryRecordList } from '@components/business/memory'
import { MemoryBatchActionDock } from '@components/settings/memory/MemoryBatchActionDock'
import { MemoryDeleteDialog } from '@components/settings/memory/MemoryDeleteDialog'
import { MemoryEditDialog } from '@components/settings/memory/MemoryEditDialog'
import { MemoryInspectDialog } from '@components/settings/memory/MemoryInspectDialog'
import { CandidateQueue } from '@/features/memory/components/CandidateQueue'
import { MemoryAssistantDrawer } from '@/features/memory/components/MemoryAssistantDrawer'
import { MemoryScopePanel } from '@/features/memory/components/MemoryScopePanel'
import { MemorySummaryStrip } from '@/features/memory/components/MemorySummaryStrip'
import type { MemoryPageModel } from '@/features/memory/hooks/useMemoryPageModel'

import styles from '@/styles/features/memory/MemoryPage.module.css'

export function MemoryPagePresentation({
  assistantOpen,
  busy,
  candidates,
  projectStats,
  selectedId,
  selectedProjectLabel,
  selectedWorkspaceRoot,
  setAssistantOpen,
  setWorkspaceScope,
  stats,
  t,
  vm,
}: MemoryPageModel): ReactElement {
  return (
    <main className={styles.root}>
      <div className={styles.pageShell}>
        <header className={styles.header}>
          <div className={styles.titleBlock}>
            <div className={styles.titleLine}>
              <DatabaseIcon size={22} />
              <Title level={2} className={styles.pageTitle}>
                {t('memoryPage.title')}
              </Title>
            </div>
            <p className={styles.subtitle}>{t('memoryPage.subtitle')}</p>
          </div>
          <div className={styles.headerActions}>
            {selectedProjectLabel ? (
              <span className={styles.scopeChip} title={selectedWorkspaceRoot as string}>
                <span>{t('memoryPage.selectedProject', { project: selectedProjectLabel })}</span>
                <button
                  type="button"
                  className={styles.scopeChipButton}
                  onClick={() => setWorkspaceScope(null)}
                  aria-label={t('memoryPage.clearWorkspaceScope')}
                >
                  <XIcon size={13} />
                </button>
              </span>
            ) : null}
            <IconButton
              label={t('common.refresh')}
              variant="ghost"
              size="icon-sm"
              disabled={busy}
              onClick={() => {
                void vm.refresh()
              }}
            >
              <ArrowClockwiseIcon size={18} />
            </IconButton>
            <IconButton
              label={t('memoryPage.askAi')}
              variant="ghost"
              size="icon-sm"
              aria-pressed={assistantOpen}
              className={optionalWhen(assistantOpen, styles.assistantIconActive)}
              onClick={() => setAssistantOpen((open) => !open)}
            >
              <SparkleIcon size={18} />
            </IconButton>
          </div>
        </header>

        <div className={styles.contentGrid}>
          <div className={styles.mainColumn}>
            <section className={styles.insightsGrid} aria-label={t('memoryPage.metricsAriaLabel')}>
              <MemorySummaryStrip stats={stats} />
              {!projectStats.projectScopes.isEmpty ? (
                <MemoryScopePanel
                  stats={projectStats}
                  selectedWorkspaceRoot={selectedWorkspaceRoot}
                  onSelectScope={(workspaceRoot) => setWorkspaceScope(workspaceRoot)}
                />
              ) : null}
              {candidates.length > 0 ? (
                <CandidateQueue
                  candidates={candidates}
                  selectedId={selectedId}
                  submitting={vm.overview.submitting}
                  onSelect={vm.list.records.onSelect}
                  onApprove={vm.actions.approveCandidate}
                />
              ) : null}
            </section>

            <section className={styles.recordsPanel}>
              <div className={styles.recordsHeader}>
                <div>
                  <Title level={3} className={styles.sectionTitle}>
                    {t('memory.listTitle')}
                  </Title>
                </div>
                <div className={styles.recordsToolbar}>
                  <div className={styles.searchBox}>
                    <MagnifyingGlassIcon size={15} />
                    <Input
                      size="sm"
                      value={vm.search.query}
                      placeholder={t('memory.searchPlaceholder')}
                      disabled={busy}
                      onChange={(event) => vm.search.setQuery(event.target.value)}
                      aria-label={t('memory.searchPlaceholder')}
                    />
                  </div>
                </div>
              </div>
              <div className={styles.recordsBody}>
                <MemoryRecordList
                  {...vm.list.records}
                  scrollableBody
                  borderless
                  rootStyle={{ flex: '1 1 0%', minHeight: 0 }}
                  bodyMaxHeight="100%"
                  tableFooterSlot={
                    optionalWhen((vm.selection.count > 0), ((
                      <MemoryBatchActionDock
                        visible
                        count={vm.selection.count}
                        submitting={vm.overview.submitting}
                        canArchive={vm.selection.canArchive}
                        onArchive={() => {
                          void vm.actions.runBatchArchive()
                        }}
                        onDelete={vm.actions.openBatchDeleteDialog}
                        onClear={vm.actions.clearRowSelection}
                      />
                    )))
                  }
                />
              </div>
            </section>
          </div>
        </div>
      </div>

      {assistantOpen && <MemoryAssistantDrawer onClose={() => setAssistantOpen(false)} />}

      <MemoryInspectDialog
        open={vm.inspectOpen}
        detail={vm.detail}
        onOpenChange={vm.actions.setInspectOpen}
      />
      <MemoryEditDialog
        open={vm.dialog.editOpen}
        submitting={vm.overview.submitting}
        draft={vm.dialog.draft}
        draftKindOptions={vm.dialog.draftKindOptions}
        title={vm.dialog.title}
        description={vm.dialog.description}
        action={vm.dialog.action}
        onOpenChange={vm.actions.setEditOpen}
        onDraftChange={vm.actions.updateDraft}
        onSave={() => {
          void vm.actions.saveDraft()
        }}
      />
      <MemoryDeleteDialog
        mode="single"
        open={!!vm.dialog.deleteTarget}
        memoryTitle={vm.dialog.deleteTarget?.title ?? ''}
        submitting={vm.overview.submitting}
        onOpenChange={(open) => {
          if (!open) {
            vm.actions.setDeleteTarget(null)
          }
        }}
        onConfirm={() => {
          void vm.actions.deleteMemory()
        }}
      />
      <MemoryDeleteDialog
        mode="batch"
        open={vm.dialog.batchDeleteOpen}
        count={vm.selection.count}
        submitting={vm.overview.submitting}
        onOpenChange={vm.actions.setBatchDeleteOpen}
        onConfirm={() => {
          void vm.actions.confirmBatchDelete()
        }}
      />
    </main>
  )
}
