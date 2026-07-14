import type { HTMLAttributes, ReactElement, ReactNode } from 'react'

import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/business/topbar/TopBarControlFrame.module.css'

const cx = StyleUtils.bindCx(styles)

export interface TopBarControlFrameProps
  extends Omit<HTMLAttributes<HTMLDivElement>, 'className'> {
  accent?: boolean
  busy?: boolean
  children: ReactNode
  className?: string
  plain?: boolean
  tone?: 'default' | 'muted'
}

export interface TopBarControlSlotProps
  extends Omit<HTMLAttributes<HTMLSpanElement>, 'className'> {
  children: ReactNode
  className?: string
}

export function TopBarControlFrame({
  accent = true,
  busy = false,
  children,
  className,
  plain = false,
  tone = 'default',
  ...props
}: TopBarControlFrameProps): ReactElement {
  return (
    <div
      {...props}
      className={StyleUtils.cn(
        cx(
          'frame',
          accent && !plain && 'frameAccent',
          busy && 'frameBusy',
          plain && 'framePlain',
          tone === 'muted' && 'frameMuted'
        ),
        className
      )}
    >
      {children}
    </div>
  )
}

export function TopBarControlMain({
  children,
  className,
  ...props
}: TopBarControlSlotProps): ReactElement {
  return (
    <span {...props} className={StyleUtils.cn(cx('main'), className)}>
      {children}
    </span>
  )
}

export function TopBarControlActionGroup({
  children,
  className,
  ...props
}: TopBarControlSlotProps): ReactElement {
  return (
    <span {...props} className={StyleUtils.cn(cx('actionGroup'), className)}>
      {children}
    </span>
  )
}

export function TopBarControlDivider({
  className,
  ...props
}: Omit<HTMLAttributes<HTMLSpanElement>, 'className'> & {
  className?: string
}): ReactElement {
  return <span {...props} className={StyleUtils.cn(cx('divider'), className)} aria-hidden="true" />
}

export function getTopBarControlActionButtonClassName(className?: string): string {
  return StyleUtils.cn(cx('actionButton'), className)
}

export function getTopBarControlMainButtonClassName(className?: string): string {
  return StyleUtils.cn(cx('mainButton'), className)
}

export function getTopBarControlMainClassName(className?: string): string {
  return StyleUtils.cn(cx('main'), className)
}

export function getTopBarControlPanelClassName(className?: string): string {
  return StyleUtils.cn(cx('panel'), className)
}
