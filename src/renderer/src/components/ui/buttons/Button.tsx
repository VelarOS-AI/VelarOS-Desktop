import React, { memo } from 'react'
import { Slot } from '@radix-ui/react-slot'
import { type VariantProps, cva } from 'class-variance-authority'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/Button.module.css'

const buttonVariants = cva(styles.base, {
  variants: {
    variant: {
      default: styles.variantDefault,
      destructive: styles.variantDestructive,
      destructiveOutline: styles.variantDestructiveOutline,
      destructiveGhost: styles.variantDestructiveGhost,
      outline: styles.variantOutline,
      secondary: styles.variantSecondary,
      ghost: styles.variantGhost,
      link: styles.variantLink,
    },
    size: {
      default: styles.sizeDefault,
      sm: styles.sizeSm,
      lg: styles.sizeLg,
      /** Full-width multiline rows (lists, pickers); no fixed control height */
      block: styles.sizeBlock,
      icon: styles.sizeIcon,
      'icon-sm': styles.sizeIconSm,
      'icon-lg': styles.sizeIconLg,
    },
  },
  defaultVariants: {
    variant: 'default',
    size: 'default',
  },
})

export interface ButtonProps
  extends React.ComponentProps<'button'>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

export const Button = memo(
  ({ className, variant, size, asChild = false, ...props }: ButtonProps): React.ReactElement => {
    const Comp = asChild ? Slot : 'button'
    return (
      <Comp
        data-slot="button"
        data-variant={variant}
        data-size={size}
        className={StyleUtils.cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    )
  }
)

Button.displayName = 'Button'
