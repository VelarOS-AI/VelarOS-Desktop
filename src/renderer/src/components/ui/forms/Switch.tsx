import * as SwitchPrimitive from '@radix-ui/react-switch'
import React, { memo } from 'react'
import { type VariantProps, cva } from 'class-variance-authority'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/Switch.module.css'

const switchVariants = cva(styles.base, {
  variants: {
    tone: {
      default: styles.toneDefault,
      neutral: styles.toneNeutral,
    },
    size: {
      default: styles.sizeDefault,
      sm: styles.sizeSm,
    },
  },
  defaultVariants: {
    tone: 'default',
    size: 'default',
  },
})

export interface SwitchProps
  extends Omit<React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>, 'onCheckedChange'>,
    VariantProps<typeof switchVariants> {
  checked: boolean
  onCheckedChange?: (checked: boolean) => void
}

export const Switch = memo(({
  checked,
  tone,
  size,
  className,
  onCheckedChange,
  ...props
}: SwitchProps): React.ReactElement => (
  <SwitchPrimitive.Root
    checked={checked}
    data-slot="switch"
    className={StyleUtils.cn(switchVariants({ tone, size }), className)}
    onCheckedChange={onCheckedChange}
    {...props}
  >
    <SwitchPrimitive.Thumb className={styles.thumb} />
  </SwitchPrimitive.Root>
))

Switch.displayName = 'Switch'
