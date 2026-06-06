import React, { memo } from 'react'
import { XIcon } from '@phosphor-icons/react'
import { cva,type VariantProps } from 'class-variance-authority'

import { cn } from '../../lib/cn'
const tagVariants = cva('velar-tag', {
  variants: {
    variant: {
      default: 'velar-tag-variant-default',
      secondary: 'velar-tag-variant-secondary',
      outline: 'velar-tag-variant-outline',
      success: 'velar-tag-variant-success',
      warning: 'velar-tag-variant-warning',
      error: 'velar-tag-variant-error',
      info: 'velar-tag-variant-info',
    },
  },
  defaultVariants: {
    variant: 'default',
  },
})

export interface TagProps extends Omit<React.ComponentProps<'span'>, 'children'>, VariantProps<typeof tagVariants> {
  children?: React.ReactNode
  icon?: React.ReactNode
  closable?: boolean
  onClose?: () => void
  closeLabel?: string
}

export const Tag = memo(
  ({
    className,
    variant,
    icon,
    closable = false,
    onClose,
    closeLabel = 'Remove',
    children,
    ...props
  }: TagProps): React.ReactElement => (
    <span data-slot="tag" className={cn(tagVariants({ variant }), className)} {...props}>
      {isPresent(icon) ? <span className={'velar-tag-lead-icon'}>{icon}</span> : null}
      <span className={'velar-tag-label'}>{children}</span>
      {closable && isPresent(onClose) ? (
        <button
          type="button"
          className={'velar-tag-close'}
          aria-label={closeLabel}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onClose()
          }}
        >
          <XIcon size={10} weight="bold" aria-hidden />
        </button>
      ) : null}
    </span>
  )
)

Tag.displayName = 'Tag'
