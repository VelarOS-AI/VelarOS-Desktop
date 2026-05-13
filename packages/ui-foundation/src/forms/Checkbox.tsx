import { CheckIcon } from '@phosphor-icons/react'
import { memo, useLayoutEffect, useRef, type InputHTMLAttributes, type ReactElement } from 'react'
import { type VariantProps, cva } from 'class-variance-authority'
import { cn } from '../lib/cn'
const checkboxVariants = cva('velar-checkbox', {
  variants: {
    size: {
      default: 'velar-checkbox-size-default',
      sm: 'velar-checkbox-size-sm',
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
      className={cn(
        checkboxVariants({ size }),
        checked && 'velar-checkbox-checked',
        disabled && 'velar-checkbox-disabled',
        className,
      )}
    >
      <input
        {...props}
        ref={inputRef}
        checked={checked}
        className={'velar-checkbox-input'}
        disabled={disabled}
        type="checkbox"
        onChange={(event) => onCheckedChange?.(event.target.checked)}
      />
      <span className={'velar-checkbox-indicator'}>
        <CheckIcon size={12} weight="bold" />
      </span>
    </label>
  )
})

Checkbox.displayName = 'Checkbox'
