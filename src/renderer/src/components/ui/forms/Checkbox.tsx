import { CheckIcon } from '@phosphor-icons/react'
import { memo, type InputHTMLAttributes, type ReactElement } from 'react'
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
  onCheckedChange?: (checked: boolean) => void
}

export const Checkbox = memo(({
  checked,
  size,
  className,
  disabled,
  onCheckedChange,
  ...props
}: CheckboxProps): ReactElement => (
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
))

Checkbox.displayName = 'Checkbox'
