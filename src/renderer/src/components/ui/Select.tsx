import { CheckIcon, CaretDownIcon } from '@phosphor-icons/react'
import * as SelectPrimitive from '@radix-ui/react-select'
import { memo, useMemo, type ReactElement, type ReactNode } from 'react'
import { type VariantProps, cva } from 'class-variance-authority'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/ui/Select.module.css'

const selectVariants = cva(styles.trigger, {
  variants: {
    variant: {
      default: styles.variantDefault,
      bare: styles.variantBare,
    },
    size: {
      default: styles.sizeDefault,
      sm: styles.sizeSm,
    },
  },
  defaultVariants: {
    variant: 'default',
    size: 'default',
  },
})

export interface SelectOption<T extends string = string> {
  value: T
  label: string
  description?: string
  icon?: ReactNode
}

export interface SelectProps<T extends string = string> extends VariantProps<
  typeof selectVariants
> {
  value?: T
  options: SelectOption<T>[]
  placeholder?: string
  disabled?: boolean
  className?: string
  showSelectedLabel?: boolean
  onChange: (value: T) => void
}

function SelectImpl<T extends string>({
  value,
  options,
  placeholder,
  disabled = false,
  className,
  variant,
  size,
  showSelectedLabel = true,
  onChange,
}: SelectProps<T>): ReactElement {
  const selected = useMemo(
    () => options.find((option) => option.value === value) ?? null,
    [options, value]
  )
  const shouldShowSelectedLabel = showSelectedLabel || !selected?.icon

  return (
    <SelectPrimitive.Root
      value={value}
      disabled={disabled}
      onValueChange={(next) => onChange(next as T)}
    >
      <SelectPrimitive.Trigger
        data-slot="select-trigger"
        className={StyleUtils.cn(selectVariants({ variant, size }), className)}
        aria-label={selected?.label ?? placeholder}
      >
        <span className={styles.triggerContent}>
          {!!selected?.icon && <span className={styles.triggerIcon}>{selected.icon}</span>}
          <SelectPrimitive.Value
            className={shouldShowSelectedLabel ? undefined : styles.triggerValueHidden}
            placeholder={placeholder}
          >
            {selected?.label ?? placeholder}
          </SelectPrimitive.Value>
        </span>
        <SelectPrimitive.Icon className={styles.triggerCaret}>
          <CaretDownIcon size={16} />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>

      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          data-slot="select-content"
          className={styles.content}
          position="popper"
          sideOffset={10}
        >
          <SelectPrimitive.Viewport className={styles.viewport}>
            {options.map((option) => (
              <SelectPrimitive.Item key={option.value} value={option.value} className={styles.item}>
                <span className={styles.itemContent}>
                  {!!option.icon && <span className={styles.itemIcon}>{option.icon}</span>}
                  <span className={styles.itemMeta}>
                    <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                    {!!option.description && (
                      <span className={styles.itemDescription}>{option.description}</span>
                    )}
                  </span>
                </span>
                <SelectPrimitive.ItemIndicator className={styles.itemIndicator}>
                  <CheckIcon size={16} weight="bold" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}

export const Select = memo(SelectImpl) as <T extends string>(props: SelectProps<T>) => ReactElement
;(Select as { displayName?: string }).displayName = 'Select'
