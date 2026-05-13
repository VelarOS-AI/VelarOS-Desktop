import { useCallback, useState, type ReactElement } from 'react'
import { FunnelSimpleIcon } from '@phosphor-icons/react'
import type { MemoryFilterKind } from '@components/business/memory/memoryViewModels'
import {
  AnchoredPopover,
  Button,
  Checkbox,
  IconButton,
  Text,
  type DataTableSelectionHeaderApi,
  type SelectOption,
} from '@velaros/ui-foundation'
import { useI18n } from '@/i18n'
import filterStyles from '@/styles/components/business/memory/MemoryTableKindFilter.module.css'
import styles from '@/styles/components/business/memory/MemoryTableSelectionHeader.module.css'

export interface MemoryTableSelectionHeaderProps {
  api: DataTableSelectionHeaderApi
  kindFilter: MemoryFilterKind
  kindOptions: SelectOption<MemoryFilterKind>[]
  loading: boolean
  submitting: boolean
  onKindChange: (value: MemoryFilterKind) => void
}

export function MemoryTableSelectionHeader({
  api,
  kindFilter,
  kindOptions,
  loading,
  submitting,
  onKindChange,
}: MemoryTableSelectionHeaderProps): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const busy = loading || submitting

  const handlePickKind = useCallback(
    (next: MemoryFilterKind) => {
      onKindChange(next)
      setOpen(false)
    },
    [onKindChange],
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
