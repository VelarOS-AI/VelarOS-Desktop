import { ArrowClockwiseIcon, MagnifyingGlassIcon } from '@phosphor-icons/react'
import type { ReactElement, RefObject } from 'react'

import { AnchoredPopover, IconButton, Input } from '@velaros/ui-foundation'
import { SettingsSection } from '@velaros/ui-velar'

import { MemoryRecordList } from '@components/business/memory'
import { useMemorySectionSearchPopover } from '@hooks/settings/memory/useMemorySectionSearchPopover'
import { useMemorySettings } from '@hooks/settings/memory/useMemorySettings'
import { useMemoryTableViewportLayout } from '@hooks/settings/memory/useMemoryTableViewportLayout'
import { useI18n } from '@/i18n'

import { MemoryBatchActionDock } from './MemoryBatchActionDock'
import { MemoryDeleteDialog } from './MemoryDeleteDialog'
import { MemoryEditDialog } from './MemoryEditDialog'
import { MemoryInspectDialog } from './MemoryInspectDialog'

import styles from '@/styles/components/settings/memory/MemorySettingsPanel.module.css'

type MemorySettingsViewModel = ReturnType<typeof useMemorySettings>

function MemorySectionSearchPopover({
  open,
  onOpenChange,
  panelRef,
  query,
  onQueryChange,
  disabled,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  panelRef: RefObject<Nullable<HTMLDivElement>>
  query: string
  onQueryChange: (value: string) => void
  disabled: boolean
}): ReactElement {
  const { t } = useI18n()

  return (
    <AnchoredPopover
      open={open}
      onOpenChange={onOpenChange}
      side="bottom"
      align="start"
      sideOffset={4}
      widthStrategy="content"
      anchorClassName={styles.searchAnchor}
      className={styles.searchPopover}
      anchor={({ getAnchorProps }) => {
        const anchorProps = getAnchorProps<HTMLButtonElement>({ disabled })
        return (
          <IconButton
            {...anchorProps}
            label={t('memory.sectionSearchAriaLabel')}
            variant="ghost"
            size="icon-sm"
            className={styles.searchIconBtn}
          >
            <MagnifyingGlassIcon size={18} />
          </IconButton>
        )
      }}
    >
      <div ref={panelRef} className={styles.searchPopoverInner}>
        <Input
          size="sm"
          className={styles.searchInput}
          value={query}
          placeholder={t('memory.searchPlaceholder')}
          disabled={disabled}
          onChange={(event) => onQueryChange(event.target.value)}
          aria-label={t('memory.searchPlaceholder')}
        />
      </div>
    </AnchoredPopover>
  )
}

function MemorySettingsPanelBody({ vm }: { vm: MemorySettingsViewModel }): ReactElement {
  const { overview, list, detail, dialog, selection, actions, inspectOpen } = vm
  const layout = useMemoryTableViewportLayout()

  return (
    <>
      <div className={styles.tableRegion} style={layout.tableRegionStyle}>
        <MemoryRecordList
          {...list.records}
          scrollableBody
          borderless
          rootStyle={{ flex: '1 1 0%', minHeight: 0 }}
          bodyMaxHeight={layout.bodyScrollMaxHeightPx}
          tableFooterSlot={
            optionalWhen((selection.count > 0), ((
              <MemoryBatchActionDock
                visible
                count={selection.count}
                submitting={overview.submitting}
                canArchive={selection.canArchive}
                onArchive={() => {
                  void actions.runBatchArchive()
                }}
                onDelete={() => {
                  actions.openBatchDeleteDialog()
                }}
                onClear={() => {
                  actions.clearRowSelection()
                }}
              />
            )))
          }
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

      <MemoryDeleteDialog
        mode="batch"
        open={dialog.batchDeleteOpen}
        count={selection.count}
        submitting={overview.submitting}
        onOpenChange={(open) => {
          actions.setBatchDeleteOpen(open)
        }}
        onConfirm={() => {
          void actions.confirmBatchDelete()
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
          <MemorySectionSearchPopover
            open={sectionSearch.open}
            onOpenChange={sectionSearch.setOpen}
            panelRef={sectionSearch.panelRef}
            query={vm.search.query}
            onQueryChange={vm.search.setQuery}
            disabled={searchBusy}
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
