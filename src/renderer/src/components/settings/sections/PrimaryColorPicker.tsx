import { type ReactElement } from 'react'
import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown'
import { HexColorInput, HexColorPicker } from 'react-colorful'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { AnchoredPopover } from '@velaros-ai/ui/primitives/overlays/AnchoredPopover'

import { usePrimaryColorPicker } from '@/hooks/settings/usePrimaryColorPicker'

import styles from '@/styles/components/settings/SystemPrimaryColorPicker.module.css'

interface PrimaryColorPickerProps {
  label: string
  value: string
  onChange: (value: string) => void
}

export function PrimaryColorPicker({
  label,
  value,
  onChange,
}: PrimaryColorPickerProps): ReactElement {
  const { open, setOpen, color, handleColorChange } = usePrimaryColorPicker({ value, onChange })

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
      <div className={styles.panel}>
        <HexColorPicker color={color} onChange={handleColorChange} aria-label={label} />
        <label className={styles.hexInputRow}>
          <span className={styles.hexInputLabel}>HEX</span>
          <HexColorInput
            aria-label={`${label} HEX`}
            className={`velar-input velar-input-size-sm velar-input-variant-default ${styles.hexInput}`}
            color={color}
            onChange={handleColorChange}
            prefixed
          />
        </label>
      </div>
    </AnchoredPopover>
  )
}
