import { type ReactElement, type ReactNode } from 'react'
import { CheckCircleIcon, WarningCircleIcon, XCircleIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils/style/style.utils'

import { Text } from '@velaros/ui-foundation/display/Text'
import { Inline } from '@velaros/ui-foundation/layout/Inline'
import { BubbleTooltip } from '@velaros/ui-foundation/overlays/Tooltip'

import { useWindowDragRegion } from '@hooks/ui/useWindowDragRegion'
import type { ChatStatusTone } from '@utils/chat/chatStatus.utils'

import styles from '@/styles/components/shell/TopBar.module.css'

export interface TopBarStatus {
  label: string
  detail?: string
  tone: ChatStatusTone
}

export interface TopBarMeta {
  title?: string
  contextControl?: ReactNode
  contextControlLayout?: 'auto' | 'fill'
  status?: TopBarStatus
}

export interface TopBarActions {
  rightSlot?: ReactNode
}

interface TopBarProps {
  meta?: TopBarMeta
  actions?: TopBarActions
}

const cx = StyleUtils.bindCx(styles)
type VisibleTopBarStatusTone = Exclude<ChatStatusTone, 'idle'>

function renderStatusIcon(tone: VisibleTopBarStatusTone): ReactElement {
  switch (tone) {
    case 'running':
      return <span className={styles.statusRunningDot} aria-hidden="true" />
    case 'success':
      return <CheckCircleIcon size={16} weight="fill" />
    case 'warning':
      return <WarningCircleIcon size={16} weight="fill" />
    case 'error':
      return <XCircleIcon size={16} weight="fill" />
  }
}

export function TopBar({ meta, actions }: TopBarProps): ReactElement {
  const { dragProps, noDragProps } = useWindowDragRegion()
  const title = meta?.title
  const contextControl = meta?.contextControl
  const contextControlLayout = meta?.contextControlLayout ?? 'auto'
  const status = meta?.status
  const rightSlot = actions?.rightSlot

  const statusTooltip = status?.detail ? `${status.label}: ${status.detail}` : status?.label

  return (
    <header {...dragProps} className={styles.root}>
      <Inline className={styles.meta} gap="md">
        <Inline className={styles.titleRow} gap="sm">
          {contextControl && (
            <div
              {...noDragProps}
              className={cx('noDragRegion', contextControlLayout === 'fill' && 'noDragRegionFill')}
            >
              {contextControl}
            </div>
          )}
          {!!title && <p className={styles.title}>{title}</p>}
          {status && status.tone !== 'idle' && (
            <BubbleTooltip
              side="right"
              align="center"
              sideOffset={10}
              ariaLabel={statusTooltip}
              contentClassName={styles.statusTooltipBubble}
              arrowClassName={styles.statusTooltipBubbleArrow}
              arrowWidth={14}
              arrowHeight={10}
              content={
                <div className={styles.statusTooltip}>
                  <Text className={styles.statusTooltipLabel}>{status.label}</Text>
                  {status.detail && (
                    <>
                      <span className={styles.statusTooltipSeparator} aria-hidden="true" />
                      <Text className={styles.statusTooltipDetail}>{status.detail}</Text>
                    </>
                  )}
                </div>
              }
            >
              <span
                {...noDragProps}
                className={cx('statusIndicator', status.tone)}
                aria-label={statusTooltip}
                tabIndex={0}
              >
                {renderStatusIcon(status.tone)}
              </span>
            </BubbleTooltip>
          )}
        </Inline>
      </Inline>

      <Inline {...noDragProps} className={styles.actions} gap="sm">
        {rightSlot}
      </Inline>
    </header>
  )
}
