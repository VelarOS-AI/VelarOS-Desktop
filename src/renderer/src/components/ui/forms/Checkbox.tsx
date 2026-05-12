import { CheckIcon } from '@phosphor-icons/react'
import { memo, useLayoutEffect, useRef, type InputHTMLAttributes, type ReactElement } from 'react'
import { type VariantProps, cva } from 'class-variance-authority'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/Checkbox.module.css'

const checkboxVariants = cva(styles.root, {
  variants: {
    size: {
      default: styles.sizeDefault,
      sm: styles.sizeSm,
    },
  },
  defaultVariants: {
    size: 'default',
  },
})

export interface CheckboxProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'type' | 'onChange'>,
    VariantProps<typeof checkboxVariants> {
  checked: boolean
  /** Tri-state header checkbox (e.g. table select-all). */
  indeterminate?: boolean
  onCheckedChange?: (checked: boolean) => void
}

export const Checkbox = memo(({
  checked,
  indeterminate = false,
  size,
  className,
  disabled,
  onCheckedChange,
  ...props
}: CheckboxProps): ReactElement => {
  const inputRef = useRef<HTMLInputElement>(null)

  useLayoutEffect(() => {
    const node = inputRef.current
    if (node) {
      node.indeterminate = Boolean(indeterminate)
    }
  }, [checked, indeterminate])

  return (
    <label
      data-slot="checkbox"
      className={StyleUtils.cn(
        checkboxVariants({ size }),
        checked && styles.checked,
        disabled && styles.disabled,
        className,
      )}
    >
      <input
        {...props}
        ref={inputRef}
        checked={checked}
        className={styles.input}
        disabled={disabled}
        type="checkbox"
        onChange={(event) => onCheckedChange?.(event.target.checked)}
      />
      <span className={styles.indicator}>
        <CheckIcon size={12} weight="bold" />
      </span>
    </label>
  )
})

Checkbox.displayName = 'Checkbox'
