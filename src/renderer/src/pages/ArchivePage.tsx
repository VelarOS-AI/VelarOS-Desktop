import type { ReactElement } from 'react'
import { ArchiveIcon } from '@phosphor-icons/react/dist/csr/Archive'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { ChatCircleTextIcon } from '@phosphor-icons/react/dist/csr/ChatCircleText'
import { FolderSimpleIcon } from '@phosphor-icons/react/dist/csr/FolderSimple'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { BoxArrowUpIcon } from '@phosphor-icons/react/dist/csr/BoxArrowUp'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Empty } from '@velaros-ai/ui/primitives/display/Empty'
import { Checkbox } from '@velaros-ai/ui/primitives/forms/Checkbox'
import { SearchField } from '@velaros-ai/ui/primitives/forms/SearchField'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import { DesktopPage } from '@/components/shell/DesktopPage'
import { type ArchiveItem, useArchivePage } from '@/features/archive/useArchivePage'
import { useI18n } from '@/i18n/core/I18nContext'
import styles from '@/styles/pages/ArchivePage.module.css'

interface ArchiveSelectionActionsProps {
  count: number
  busy: boolean
  blocked: boolean
  onClear: () => void
  onRestore: () => void
  onDelete: () => void
}

function ArchiveSelectionActions({
  count,
  busy,
  blocked,
  onClear,
  onRestore,
  onDelete,
}: ArchiveSelectionActionsProps): ReactElement {
  const { t } = useI18n()
  return (
    <div
      className={styles.batchActions}
      role="group"
      aria-label={t('archive.selectedCount', { count })}
    >
      <IconButton size="icon-sm" label={t('common.cancel')} disabled={busy} onClick={onClear}>
        <XIcon size={16} aria-hidden="true" />
      </IconButton>
      <IconButton
        size="icon-sm"
        label={t('archive.restore')}
        disabled={blocked}
        onClick={onRestore}
      >
        <BoxArrowUpIcon size={16} aria-hidden="true" />
      </IconButton>
      <IconButton
        size="icon-sm"
        className={styles.deleteButton}
        label={t('archive.deletePermanently')}
        disabled={blocked}
        onClick={onDelete}
      >
        <TrashIcon size={16} aria-hidden="true" />
      </IconButton>
    </div>
  )
}

export default function ArchivePage(): ReactElement {
  const model = useArchivePage()
  const { t, folders, sessions, selected, pendingDelete, busy } = model
  const blocked = (item: ArchiveItem) => busy || model.isPending(item)
  const selectionBlocked = busy || selected.some(model.isPending)
  function renderRow(item: ArchiveItem, parentSelected = false): ReactElement {
    const folder = item.kind === 'folder'
    const open = folder && model.expanded.has(item.id)
    const checked = model.isSelected(item)
    const disabled = blocked(item) || parentSelected
    return (
      <div key={item.id}>
        <div className={styles.row} data-selected={checked || undefined}>
          <Checkbox
            checked={checked}
            disabled={disabled}
            aria-label={t('archive.selectItem', { title: item.title })}
            onCheckedChange={(value) => model.select([item], value)}
          />
          {folder ? (
            <button
              type="button"
              className={styles.folderToggle}
              aria-expanded={open}
              disabled={busy}
              onClick={() => model.toggleFolder(item)}
            >
              <span className={styles.rowIcon}>
                <FolderSimpleIcon size={18} weight="duotone" aria-hidden="true" />
              </span>
              <strong>{item.title}</strong>
              <CaretRightIcon size={13} className={styles.folderCaret} aria-hidden="true" />
            </button>
          ) : (
            <>
              <span className={styles.rowIcon}>
                <ChatCircleTextIcon size={17} aria-hidden="true" />
              </span>
              <div className={styles.conversationMeta}>
                <strong>{item.title}</strong>
              </div>
            </>
          )}
          <div className={styles.rowActions}>
            <IconButton
              size="icon-sm"
              variant="ghost"
              label={t('archive.restore')}
              disabled={disabled}
              onClick={() => void model.run([item], 'restore')}
            >
              <BoxArrowUpIcon size={16} aria-hidden="true" />
            </IconButton>
            <IconButton
              size="icon-sm"
              variant="ghost"
              className={styles.deleteButton}
              label={t('archive.deletePermanently')}
              disabled={disabled}
              onClick={() => model.setConfirmation([item])}
            >
              <TrashIcon size={16} />
            </IconButton>
          </div>
        </div>
        {folder && open && (
          <div className={styles.folderMembers}>
            {item.members.map((member) => renderRow(member, checked))}
          </div>
        )}
      </div>
    )
  }
  function renderSection(title: string, items: readonly ArchiveItem[]): ReactElement {
    const selectable = items.filter((item) => !model.isPending(item))
    const checked = selectable.filter(model.isSelected).length
    return (
      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <Checkbox
            className={styles.groupCheckbox}
            aria-label={t('archive.selectGroup', { title })}
            checked={checked > 0 && checked === selectable.length}
            indeterminate={checked > 0 && checked < selectable.length}
            disabled={busy || !selectable.length}
            onCheckedChange={(value) => model.select(selectable, value)}
          />
          <h2 className={styles.sectionTitle}>{title}</h2>
        </div>
        <div className={styles.sessionCard}>{items.map((item) => renderRow(item))}</div>
      </section>
    )
  }
  return (
    <DesktopPage
      titleId="archive-title"
      title={t('archive.title')}
      description={t('archive.description')}
      action={
        <div className={styles.search}>
          <SearchField
            size="default"
            value={model.query}
            disabled={!model.hasArchived || busy}
            onChange={(event) => model.search(event.target.value)}
            placeholder={t('archive.searchPlaceholder')}
            aria-label={t('archive.searchPlaceholder')}
          />
        </div>
      }
    >
      {!!selected.length && (
        <ArchiveSelectionActions
          count={selected.length}
          busy={busy}
          blocked={selectionBlocked}
          onClear={model.clearSelection}
          onRestore={() => void model.run(selected, 'restore')}
          onDelete={() => model.setConfirmation(selected)}
        />
      )}
      {!folders.length && !sessions.length ? (
        <Empty
          className={styles.emptyState}
          image={
            model.hasArchived ? (
              <MagnifyingGlassIcon size={46} weight="duotone" aria-hidden="true" />
            ) : (
              <ArchiveIcon size={46} weight="duotone" aria-hidden="true" />
            )
          }
          title={t(model.hasArchived ? 'archive.noResultsTitle' : 'archive.emptyTitle')}
          role="status"
        />
      ) : (
        <div className={styles.sections}>
          {!!folders.length && renderSection(t('archive.sectionFolders'), folders)}
          {!!sessions.length && renderSection(t('archive.sectionSessions'), sessions)}
        </div>
      )}
      <SettingsPanelDialog
        open={!!pendingDelete.length}
        children={null}
        size="md"
        chroming="soft"
        title={
          pendingDelete.length > 1
            ? t('archive.deleteSelectedTitle', { count: pendingDelete.length })
            : t('archive.deleteDialogTitle', { title: pendingDelete[0]?.title ?? '' })
        }
        description={t(
          pendingDelete.some((item) => item.kind === 'folder')
            ? 'archive.deleteFoldersDescription'
            : 'archive.deleteDialogDescription'
        )}
        onOpenChange={(open) => {
          if (!open && !busy) model.setConfirmation([])
        }}
        footer={
          <>
            <Button variant="outline" disabled={busy} onClick={() => model.setConfirmation([])}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={busy || pendingDelete.some(model.isPending)}
              onClick={() => void model.run(pendingDelete, 'delete')}
            >
              {t('archive.deleteConfirmAction')}
            </Button>
          </>
        }
      />
    </DesktopPage>
  )
}
