import React, { memo } from 'react'
import { type VariantProps, cva } from 'class-variance-authority'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/Input.module.css'

const inputVariants = cva(styles.base, {
  variants: {
    variant: {
      default: styles.variantDefault,
      ghost: styles.variantGhost,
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

export interface InputProps
  extends Omit<React.ComponentProps<'input'>, 'size'>,
    VariantProps<typeof inputVariants> {}

export const Input = memo(
  ({ className, type, variant, size, ...props }: InputProps): React.ReactElement => (
    <input
      type={type}
      data-slot="input"
      className={StyleUtils.cn(inputVariants({ variant, size }), className)}
      {...props}
    />
  )
)

Input.displayName = 'Input'
