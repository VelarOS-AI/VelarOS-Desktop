import { type ReactElement } from 'react'
import { CaretDownIcon, CheckIcon } from '@phosphor-icons/react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { AnchoredPopover } from '@velaros/ui/primitives/overlays/AnchoredPopover'

import { usePrimaryColorPicker } from '@hooks/settings/usePrimaryColorPicker'
import { type PrimaryColorPresetId, PrimaryColorPresets } from '@utils/style/primaryColorTheme'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/settings/SystemPrimaryColorPicker.module.css'

export interface PrimaryColorPickerProps {
  label: string
  value: string
  onChange: (value: string) => void
}

const PrimaryColorPresetLabelKeys = {
  ink: 'settings.primaryColorPresetInk',
  indigo: 'settings.primaryColorPresetIndigo',
  midnight: 'settings.primaryColorPresetMidnight',
  ocean: 'settings.primaryColorPresetOcean',
  pine: 'settings.primaryColorPresetPine',
  slate: 'settings.primaryColorPresetSlate',
} as const satisfies Record<PrimaryColorPresetId, `settings.${string}`>

export function PrimaryColorPicker({
  label,
  value,
  onChange,
}: PrimaryColorPickerProps): ReactElement {
  const { open, setOpen, color, handleColorChange } = usePrimaryColorPicker({ value, onChange })
  const { t } = useI18n()

  return (
    <AnchoredPopover
      open={open}
      onOpenChange={setOpen}
      side="bottom"
      align="end"
      sideOffset={8}
      widthStrategy="content"
      anchorClassName={styles.anchor}
      className={styles.popover}
      anchor={({ getAnchorProps }) => {
        const anchorProps = getAnchorProps<HTMLButtonElement>()

        return (
          <Button
            {...anchorProps}
            aria-haspopup="dialog"
            aria-label={label}
            className={styles.trigger}
            size="sm"
            variant="outline"
          >
            <span className={styles.swatchFrame} aria-hidden="true">
              <span className={styles.swatch} style={{ backgroundColor: color }} />
            </span>
            <span className={styles.hexValue}>{color.toUpperCase()}</span>
            <CaretDownIcon className={styles.caret} size={14} weight="bold" aria-hidden="true" />
          </Button>
        )
      }}
    >
      <div className={styles.panel} role="group" aria-label={label}>
        {PrimaryColorPresets.map((preset) => {
          const selected = color === preset.color
          return (
            <button
              key={preset.id}
              type="button"
              className={styles.presetButton}
              data-selected={selected}
              aria-pressed={selected}
              onClick={() => {
                handleColorChange(preset.color)
                setOpen(false)
              }}
            >
              <span className={styles.presetSwatch} style={{ backgroundColor: preset.color }}>
                {selected && <CheckIcon size={14} weight="bold" aria-hidden="true" />}
              </span>
              <span className={styles.presetLabel}>
                {t(PrimaryColorPresetLabelKeys[preset.id])}
              </span>
            </button>
          )
        })}
      </div>
    </AnchoredPopover>
  )
}
