import { type ReactElement,useCallback, useState } from 'react'
import { FunnelSimpleIcon } from '@phosphor-icons/react'

import {
  AnchoredPopover,
  Button,
  Checkbox,
  type DataTableSelectionHeaderApi,
  IconButton,
  type SelectOption,
  Text,
} from '@velaros/ui-foundation'

import type {
  MemoryArchiveVisibilityFilter,
  MemoryFilterKind,
} from '@components/business/memory'
import { useI18n } from '@/i18n/core/I18nProvider'

import filterStyles from '@/styles/components/business/memory/MemoryTableKindFilter.module.css'
import styles from '@/styles/components/business/memory/MemoryTableSelectionHeader.module.css'

export interface MemoryTableSelectionHeaderProps {
  api: DataTableSelectionHeaderApi
  kindFilter: MemoryFilterKind
  kindOptions: Array<SelectOption<MemoryFilterKind>>
  archiveVisibility: MemoryArchiveVisibilityFilter
  archiveVisibilityOptions: Array<SelectOption<MemoryArchiveVisibilityFilter>>
  loading: boolean
  submitting: boolean
  onKindChange: (value: MemoryFilterKind) => void
  onArchiveVisibilityChange: (value: MemoryArchiveVisibilityFilter) => void
}

export function MemoryTableSelectionHeader({
  api,
  kindFilter,
  kindOptions,
  archiveVisibility,
  archiveVisibilityOptions,
  loading,
  submitting,
  onKindChange,
  onArchiveVisibilityChange,
}: MemoryTableSelectionHeaderProps): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const busy = loading || submitting

  const handlePickKind = useCallback(
    (next: MemoryFilterKind) => {
      onKindChange(next)
      setOpen(false)
    },
    [onKindChange]
  )

  const handlePickArchive = useCallback(
    (next: MemoryArchiveVisibilityFilter) => {
      onArchiveVisibilityChange(next)
      setOpen(false)
    },
    [onArchiveVisibilityChange]
  )

  return (
    <div className={styles.headerCell}>
      <AnchoredPopover
        open={open}
        onOpenChange={setOpen}
        side="bottom"
        align="start"
        sideOffset={6}
        widthStrategy="content"
        anchorClassName={filterStyles.anchorWrap}
        className={styles.selectionPopoverPanel}
        anchor={({ getAnchorProps }) => (
          <IconButton
            {...getAnchorProps<HTMLButtonElement>({ disabled: busy })}
            label={t('memory.kindFilterAriaLabel')}
            size="icon-sm"
            variant="ghost"
          >
            <FunnelSimpleIcon size={16} weight="bold" aria-hidden />
          </IconButton>
        )}
      >
        <p className={styles.menuTitle}>{t('memory.kindFilterMenuTitle')}</p>
        <div className={styles.kindList} role="listbox">
          {kindOptions.map((option) => (
            <Button
              key={String(option.value)}
              variant="ghost"
              size="block"
              role="option"
              aria-selected={option.value === kindFilter}
              className={styles.kindOption}
              data-active={option.value === kindFilter ? 'true' : undefined}
              onClick={() => handlePickKind(option.value)}
            >
              {option.label}
            </Button>
          ))}
        </div>
        <p className={styles.menuTitle}>{t('memory.archiveFilterSectionTitle')}</p>
        <div className={styles.kindList} role="listbox">
          {archiveVisibilityOptions.map((option) => (
            <Button
              key={String(option.value)}
              variant="ghost"
              size="block"
              role="option"
              aria-selected={option.value === archiveVisibility}
              className={styles.kindOption}
              data-active={option.value === archiveVisibility ? 'true' : undefined}
              onClick={() => handlePickArchive(option.value)}
            >
              {option.label}
            </Button>
          ))}
        </div>
        <div className={styles.selectSection}>
          <Checkbox
            size="sm"
            checked={api.allPageSelected}
            indeterminate={api.somePageSelected && !api.allPageSelected}
            disabled={api.disabled}
            aria-label={api.selectAllAriaLabel ?? t('memory.tableSelectAllPage')}
            onCheckedChange={() => {
              api.togglePageSelection()
            }}
          />
          <Text className={styles.selectAllLabel}>{t('memory.selectionPopoverSelectAll')}</Text>
        </div>
      </AnchoredPopover>
    </div>
  )
}
