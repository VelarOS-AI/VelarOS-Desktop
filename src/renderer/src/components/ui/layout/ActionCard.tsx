import React, { memo } from 'react'
import { type VariantProps, cva } from 'class-variance-authority'
import { IconButton, type IconButtonProps } from '@/components/ui/buttons/IconButton'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/ActionCard.module.css'

const actionCardVariants = cva(styles.root, {
  variants: {
    tone: {
      neutral: styles.toneNeutral,
      info: styles.toneInfo,
      success: styles.toneSuccess,
      warning: styles.toneWarning,
      error: styles.toneError,
    },
  },
  defaultVariants: {
    tone: 'neutral',
  },
})

export interface ActionCardProps
  extends Omit<React.ComponentProps<'div'>, 'title'>,
    VariantProps<typeof actionCardVariants> {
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
    <div className={StyleUtils.cn(actionCardVariants({ tone }), className)} {...props}>
      {icon ? (
        <div className={StyleUtils.cn(styles.icon, iconClassName)} aria-hidden="true">
          {icon}
        </div>
      ) : null}
      <div className={StyleUtils.cn(styles.body, bodyClassName)}>
        <div className={styles.main}>
          <div className={styles.title}>{title}</div>
          {description ? <div className={styles.description}>{description}</div> : null}
          {children ? <div className={styles.content}>{children}</div> : null}
        </div>
        {actions ? (
          <div className={StyleUtils.cn(styles.actions, actionsClassName)}>{actions}</div>
        ) : null}
      </div>
    </div>
  )
)

ActionCard.displayName = 'ActionCard'

export type ActionCardCodeProps = React.ComponentProps<'code'>

export const ActionCardCode = memo(
  ({ className, ...props }: ActionCardCodeProps): React.ReactElement => (
    <code className={StyleUtils.cn(styles.code, className)} {...props} />
  )
)

ActionCardCode.displayName = 'ActionCardCode'

export type ActionCardTextProps = React.ComponentProps<'div'>

export const ActionCardText = memo(
  ({ className, ...props }: ActionCardTextProps): React.ReactElement => (
    <div className={StyleUtils.cn(styles.text, className)} {...props} />
  )
)

ActionCardText.displayName = 'ActionCardText'

export interface ActionCardIconButtonProps extends Omit<IconButtonProps, 'size' | 'variant'> {}

export const ActionCardIconButton = memo(
  ({ className, ...props }: ActionCardIconButtonProps): React.ReactElement => (
    <IconButton
      size="icon-sm"
      variant="ghost"
      className={StyleUtils.cn(styles.actionButton, className)}
      {...props}
    />
  )
)

ActionCardIconButton.displayName = 'ActionCardIconButton'
