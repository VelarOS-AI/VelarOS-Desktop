import { useMemo } from 'react'
import { ArrowClockwiseIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { SettingsSection } from '@velaros/ui/product/layout/Settings'

import { SettingsSectionSearchPopover } from '@components/settings/shared/SettingsSectionSearchPopover'
import { useMemorySectionSearchPopover } from '@hooks/settings/memory/useMemorySectionSearchPopover'
import { useMemorySettings } from '@hooks/settings/memory/useMemorySettings'
import { MemoryGraph } from '@/features/memory/graph'
import type { MemoryGraphMemoryActions } from '@/features/memory/graph/memoryGraphMemoryActions'
import { useI18n } from '@/i18n'

import { MemoryDeleteDialog } from './MemoryDeleteDialog'
import { MemoryEditDialog } from './MemoryEditDialog'
import { MemoryInspectDialog } from './MemoryInspectDialog'

import styles from '@/styles/components/settings/memory/MemorySettingsPanel.module.css'

type MemorySettingsViewModel = ReturnType<typeof useMemorySettings>

function MemorySettingsPanelBody({ vm }: { vm: MemorySettingsViewModel }): ReactElement {
  const { overview, detail, dialog, actions, inspectOpen } = vm
  const graphMemories = vm.records.memories

  const memoryActions = useMemo<MemoryGraphMemoryActions>(
    () => ({
      submitting: overview.submitting,
      onToggleArchive: (memory) => {
        void actions.toggleArchive(memory).then(() => vm.refresh())
      },
      onDelete: actions.requestDelete,
    }),
    [actions, overview.submitting, vm]
  )

  return (
    <>
      <div className={styles.graphRegion}>
        <MemoryGraph
          memories={graphMemories}
          loading={overview.loading}
          memoryActions={memoryActions}
          onRefresh={() => {
            void vm.refresh()
          }}
          onGraphDataChanged={() => {
            void vm.refresh()
          }}
        />
      </div>

      <MemoryInspectDialog
        open={inspectOpen}
        detail={detail}
        onOpenChange={actions.setInspectOpen}
      />

      <MemoryEditDialog
        open={dialog.editOpen}
        submitting={overview.submitting}
        draft={dialog.draft}
        draftKindOptions={dialog.draftKindOptions}
        title={dialog.title}
        description={dialog.description}
        action={dialog.action}
        onOpenChange={actions.setEditOpen}
        onDraftChange={actions.updateDraft}
        onSave={() => {
          void actions.saveDraft()
        }}
      />
      <MemoryDeleteDialog
        mode="single"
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

export function MemorySettingsSection(): ReactElement {
  const vm = useMemorySettings()
  const sectionSearch = useMemorySectionSearchPopover()
  const { t } = useI18n()
  const searchBusy = vm.overview.loading || vm.overview.submitting

  return (
    <SettingsSection
      title={t('settings.tabMemory')}
      description={t('memory.panelDescription')}
      titleAddon={
        <div className={styles.titleAddons}>
          <SettingsSectionSearchPopover
            open={sectionSearch.open}
            onOpenChange={sectionSearch.setOpen}
            panelRef={sectionSearch.panelRef}
            query={vm.search.query}
            onQueryChange={vm.search.setQuery}
            disabled={searchBusy}
            ariaLabelKey="memory.sectionSearchAriaLabel"
            placeholderKey="memory.searchPlaceholder"
            anchorClassName={styles.searchAnchor}
            popoverClassName={styles.searchPopover}
            innerClassName={styles.searchPopoverInner}
            inputClassName={styles.searchInput}
            iconButtonClassName={styles.searchIconBtn}
          />
          <IconButton
            label={t('common.refresh')}
            variant="ghost"
            size="icon-sm"
            disabled={searchBusy}
            onClick={() => {
              void vm.refresh()
            }}
          >
            <ArrowClockwiseIcon size={18} />
          </IconButton>
        </div>
      }
    >
      <MemorySettingsPanelBody vm={vm} />
    </SettingsSection>
  )
}
