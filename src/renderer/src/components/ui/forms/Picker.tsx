import React, { memo, useMemo, useRef } from 'react'
import { CheckIcon, CaretDownIcon } from '@phosphor-icons/react'
import useBoolean from 'ahooks/lib/useBoolean'
import useClickAway from 'ahooks/lib/useClickAway'
import { type VariantProps, cva } from 'class-variance-authority'
import { Button } from '@/components/ui/buttons/Button'
import { List } from '@/components/ui/layout/List'
import { Panel } from '@/components/ui/layout/Panel'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/Picker.module.css'

const pickerVariants = cva(styles.root, {
  variants: {
    size: {
      sm: styles.sizeSm,
      md: styles.sizeMd,
    },
    side: {
      top: styles.sideTop,
      bottom: styles.sideBottom,
    },
  },
  defaultVariants: {
    size: 'sm',
    side: 'top',
  },
})

export interface PickerOption {
  value: string
  label: string
}

export interface PickerProps
  extends VariantProps<typeof pickerVariants> {
  value: string
  options: PickerOption[]
  title?: string
  icon?: React.ReactNode
  disabled?: boolean
  onChange: (value: string) => void
}

const cx = StyleUtils.bindCx(styles)

export const Picker = memo(({
  value,
  options,
  title,
  icon,
  disabled = false,
  onChange,
  size,
  side,
}: PickerProps): React.ReactElement => {
  const rootRef = useRef<HTMLDivElement>(null)
  const [isOpen, { setFalse, toggle }] = useBoolean(false)

  useClickAway(() => {
    setFalse()
  }, rootRef)

  const selectedOption = useMemo(
    () => options.find((option) => option.value === value) ?? { value, label: value },
    [options, value],
  )

  const canOpen = !!options.length && !disabled

  return (
    <div
      ref={rootRef}
      className={StyleUtils.cn(pickerVariants({ size, side }))}
      data-slot="picker"
    >
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={cx('trigger', disabled && 'disabled')}
        disabled={!canOpen}
        onClick={toggle}
        title={title ?? selectedOption.label}
      >
        {!!icon && <span className={styles.triggerIcon}>{icon}</span>}
        <span className={styles.triggerLabel}>{selectedOption.label}</span>
        <CaretDownIcon size={14} className={cx('caret', isOpen && 'caretOpen')} />
      </Button>

      {isOpen && (
        <Panel variant="strong" className={styles.dropdown}>
          {!!title && <div className={styles.dropdownTitle}>{title}</div>}
          <div className={styles.optionList}>
            <List
              items={options}
              keyExtractor={(option) => option.value}
              wrapper="fragment"
              renderItem={(option) => {
                const isSelected = option.value === value

                return (
                  <Button
                    key={option.value}
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={cx('optionButton', isSelected && 'optionSelected')}
                    onClick={() => {
                      onChange(option.value)
                      setFalse()
                    }}
                  >
                    <span className={styles.optionLabel}>{option.label}</span>
                    {isSelected && <CheckIcon size={16} weight="bold" className={styles.optionCheck} />}
                  </Button>
                )
              }}
            />
          </div>
        </Panel>
      )}
    </div>
  )
})

Picker.displayName = 'Picker'
