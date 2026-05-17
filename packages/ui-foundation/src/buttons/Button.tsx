import React, { forwardRef, memo } from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '../lib/cn'
const buttonVariants = cva('velar-button', {
  variants: {
    variant: {
      default: 'velar-button-variant-default',
      destructive: 'velar-button-variant-destructive',
      destructiveOutline: 'velar-button-variant-destructive-outline',
      destructiveGhost: 'velar-button-variant-destructive-ghost',
      outline: 'velar-button-variant-outline',
      secondary: 'velar-button-variant-secondary',
      ghost: 'velar-button-variant-ghost',
      link: 'velar-button-variant-link',
    },
    size: {
      default: 'velar-button-size-default',
      sm: 'velar-button-size-sm',
      lg: 'velar-button-size-lg',
      /** Full-width list/toolbar rows (menus, pickers); no fixed height; children default to one row */
      block: 'velar-button-size-block',
      icon: 'velar-button-size-icon',
      'icon-sm': 'velar-button-size-icon-sm',
      'icon-lg': 'velar-button-size-icon-lg',
    },
  },
  defaultVariants: {
    variant: 'default',
    size: 'default',
  },
})

export interface ButtonProps
  extends React.ComponentProps<'button'>, VariantProps<typeof buttonVariants> {
  active?: boolean
  asChild?: boolean
}

export const Button = memo(
  forwardRef<HTMLButtonElement, ButtonProps>(function Button(
    { active = false, className, variant, size, asChild = false, type, ...props },
    ref
  ): React.ReactElement {
    const Comp = asChild ? Slot : 'button'
    return (
      <Comp
        ref={ref}
        data-slot="button"
        data-variant={variant}
        data-size={size}
        data-active={active ? 'true' : undefined}
        className={cn(buttonVariants({ variant, size }), className)}
        // Default type avoids implicit submit inside <form>; pass type="submit" when needed.
        {...(asChild ? (type === undefined ? {} : { type }) : { type: type ?? 'button' })}
        {...props}
      />
    )
  })
)

Button.displayName = 'Button'
