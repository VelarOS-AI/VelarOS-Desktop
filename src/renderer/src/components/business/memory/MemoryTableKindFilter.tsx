import { type ReactElement, useCallback, useMemo, useState } from 'react'
import { CaretDownIcon, SlidersHorizontalIcon } from '@phosphor-icons/react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Text } from '@velaros/ui/primitives/display/Text'
import { type SelectOption } from '@velaros/ui/primitives/forms/Select'
import { AnchoredPopover } from '@velaros/ui/primitives/overlays/AnchoredPopover'

import type { MemoryArchiveVisibilityFilter, MemoryFilterKind } from '@components/business/memory'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/business/memory/MemoryTableKindFilter.module.css'

export interface MemoryTableKindFilterProps {
  value: MemoryFilterKind
  options: Array<SelectOption<MemoryFilterKind>>
  archiveVisibility: MemoryArchiveVisibilityFilter
  archiveVisibilityOptions: Array<SelectOption<MemoryArchiveVisibilityFilter>>
  loading: boolean
  submitting: boolean
  onKindChange: (value: MemoryFilterKind) => void
  onArchiveVisibilityChange: (value: MemoryArchiveVisibilityFilter) => void
  onReindexBatch: () => void
}

export function MemoryTableKindFilter({
  value,
  options,
  archiveVisibility,
  archiveVisibilityOptions,
  loading,
  submitting,
  onKindChange,
  onArchiveVisibilityChange,
  onReindexBatch,
}: MemoryTableKindFilterProps): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)

  const currentLabel = useMemo(
    () => options.find((option) => option.value === value)?.label ?? value,
    [options, value]
  )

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
            active={option.value === value}
            className={styles.kindOption}
            onClick={() => handlePickKind(option.value)}
          >
            {option.label}
          </Button>
        ))}
      </div>
      <p className={styles.archiveSectionTitle}>{t('memory.archiveFilterSectionTitle')}</p>
      <div className={styles.kindList} role="listbox">
        {archiveVisibilityOptions.map((option) => (
          <Button
            key={String(option.value)}
            variant="ghost"
            size="block"
            role="option"
            aria-selected={option.value === archiveVisibility}
            active={option.value === archiveVisibility}
            className={styles.kindOption}
            onClick={() => handlePickArchive(option.value)}
          >
            {option.label}
          </Button>
        ))}
      </div>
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
