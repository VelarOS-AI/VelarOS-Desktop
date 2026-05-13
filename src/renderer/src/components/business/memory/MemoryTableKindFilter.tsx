import { useCallback, useMemo, useState, type ReactElement } from 'react'
import { CaretDownIcon, SlidersHorizontalIcon } from '@phosphor-icons/react'
import type { MemoryFilterKind } from '@components/business/memory/memoryViewModels'
import { AnchoredPopover, Button, Checkbox, Label, Text, type SelectOption } from '@velaros/ui-foundation'
import { useI18n } from '@/i18n'
import styles from '@/styles/components/business/memory/MemoryTableKindFilter.module.css'

export interface MemoryTableKindFilterProps {
  value: MemoryFilterKind
  options: SelectOption<MemoryFilterKind>[]
  includeArchived: boolean
  includeArchivedLabel: string
  loading: boolean
  submitting: boolean
  onKindChange: (value: MemoryFilterKind) => void
  onIncludeArchivedChange: (value: boolean) => void
  onReindexBatch: () => void
}

export function MemoryTableKindFilter({
  value,
  options,
  includeArchived,
  includeArchivedLabel,
  loading,
  submitting,
  onKindChange,
  onIncludeArchivedChange,
  onReindexBatch,
}: MemoryTableKindFilterProps): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)

  const currentLabel = useMemo(
    () => options.find((option) => option.value === value)?.label ?? value,
    [options, value],
  )

  const handlePickKind = useCallback(
    (next: MemoryFilterKind) => {
      onKindChange(next)
      setOpen(false)
    },
    [onKindChange],
  )

  const busy = loading || submitting

  return (
    <AnchoredPopover
      open={open}
      onOpenChange={setOpen}
      side="bottom"
      align="end"
      sideOffset={6}
      widthStrategy="anchor"
      anchorClassName={styles.anchorWrap}
      className={styles.popoverPanel}
      anchor={({ getAnchorProps }) => (
        <Button
          variant="ghost"
          size="sm"
          {...getAnchorProps<HTMLButtonElement>({ disabled: busy })}
          disabled={busy}
          className={styles.trigger}
          aria-label={t('memory.kindFilterAriaLabel')}
        >
          <SlidersHorizontalIcon size={14} weight="bold" aria-hidden />
          <Text className={styles.triggerLabel}>{currentLabel}</Text>
          <CaretDownIcon size={12} className={styles.triggerCaret} aria-hidden />
        </Button>
      )}
    >
      <p className={styles.menuTitle}>{t('memory.kindFilterMenuTitle')}</p>
      <div className={styles.kindList} role="listbox">
        {options.map((option) => (
          <Button
            key={String(option.value)}
            variant="ghost"
            size="block"
            role="option"
            aria-selected={option.value === value}
            className={styles.kindOption}
            data-active={option.value === value ? 'true' : undefined}
            onClick={() => handlePickKind(option.value)}
          >
            {option.label}
          </Button>
        ))}
      </div>
      <Label className={styles.includeRow}>
        <Checkbox
          size="sm"
          checked={includeArchived}
          disabled={busy}
          onCheckedChange={(checked) => onIncludeArchivedChange(checked === true)}
        />
        <Text>{includeArchivedLabel}</Text>
      </Label>
      <Button
        size="sm"
        variant="outline"
        className={styles.reindexBtn}
        disabled={busy}
        onClick={() => {
          void onReindexBatch()
          setOpen(false)
        }}
      >
        {t('memory.reindexIssuesAction')}
      </Button>
    </AnchoredPopover>
  )
}
