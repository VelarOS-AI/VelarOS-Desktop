import React, { memo } from 'react'
import { cva,type VariantProps } from 'class-variance-authority'

import { IconButton, type IconButtonProps } from '@velaros/ui-foundation/buttons/IconButton'
import { cn } from '@velaros/ui-foundation/lib/cn'
const actionCardVariants = cva('velar-action-card', {
  variants: {
    tone: {
      neutral: 'velar-action-card-tone-neutral',
      info: 'velar-action-card-tone-info',
      success: 'velar-action-card-tone-success',
      warning: 'velar-action-card-tone-warning',
      error: 'velar-action-card-tone-error',
    },
  },
  defaultVariants: {
    tone: 'neutral',
  },
})

export interface ActionCardProps
  extends Omit<React.ComponentProps<'div'>, 'title'>, VariantProps<typeof actionCardVariants> {
  icon?: React.ReactNode
  title: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
  iconClassName?: string
  bodyClassName?: string
  actionsClassName?: string
}

export const ActionCard = memo(
  ({
    className,
    tone,
    icon,
    title,
    description,
    actions,
    children,
    iconClassName,
    bodyClassName,
    actionsClassName,
    ...props
  }: ActionCardProps): React.ReactElement => (
    <div className={cn(actionCardVariants({ tone }), className)} {...props}>
      {icon ? (
        <div className={cn('velar-action-card-icon', iconClassName)} aria-hidden="true">
          {icon}
        </div>
      ) : null}
      <div className={cn('velar-action-card-body', bodyClassName)}>
        <div className={'velar-action-card-main'}>
          <div className={'velar-action-card-title'}>{title}</div>
          {description ? (
            <div className={'velar-action-card-description'}>{description}</div>
          ) : null}
          {children ? <div className={'velar-action-card-content'}>{children}</div> : null}
        </div>
        {actions ? (
          <div className={cn('velar-action-card-actions', actionsClassName)}>{actions}</div>
        ) : null}
      </div>
    </div>
  )
)

ActionCard.displayName = 'ActionCard'

export type ActionCardCodeProps = React.ComponentProps<'code'>

export const ActionCardCode = memo(
  ({ className, ...props }: ActionCardCodeProps): React.ReactElement => (
    <code className={cn('velar-action-card-code', className)} {...props} />
  )
)

ActionCardCode.displayName = 'ActionCardCode'

export type ActionCardTextProps = React.ComponentProps<'div'>

export const ActionCardText = memo(
  ({ className, ...props }: ActionCardTextProps): React.ReactElement => (
    <div className={cn('velar-action-card-text', className)} {...props} />
  )
)

ActionCardText.displayName = 'ActionCardText'

export interface ActionCardIconButtonProps extends Omit<IconButtonProps, 'size' | 'variant'> {
  tone?: 'default' | 'danger'
}

export const ActionCardIconButton = memo(
  ({
    className,
    shape = 'round',
    tone = 'default',
    ...props
  }: ActionCardIconButtonProps): React.ReactElement => (
    <IconButton
      size="icon-sm"
      shape={shape}
      variant="ghost"
      className={cn(
        'velar-action-card-action-button',
        tone === 'danger' && 'velar-action-card-action-button-danger',
        className
      )}
      {...props}
    />
  )
)

ActionCardIconButton.displayName = 'ActionCardIconButton'
