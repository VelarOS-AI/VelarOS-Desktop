import { useState, type ReactElement, type ReactNode } from 'react'
import { useStableGlobalMessageTranslate, useLatest } from '@hooks/generic'
import {
  CheckCircleIcon,
  SpinnerGapIcon,
  TrashIcon,
  WarningCircleIcon,
  XCircleIcon,
} from '@phosphor-icons/react'
import { AppError } from '@shared/error'
import { BubbleTooltip, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Inline, Text } from '@velaros/ui-foundation'
import { useWindowDragRegion } from '@hooks/ui/useWindowDragRegion'
import type { ChatStatusTone } from '@utils/chat/chatStatus.utils'
import { StyleUtils } from '@utils/style/style.utils'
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
  onClearChat?: () => Promise<void>
  isClearDisabled?: boolean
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
  const { t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [clearDialogOpen, setClearDialogOpen] = useState(false)
  const [isClearing, setIsClearing] = useState(false)
  const { dragProps, noDragProps } = useWindowDragRegion()
  const title = meta?.title
  const contextControl = meta?.contextControl
  const contextControlLayout = meta?.contextControlLayout ?? 'auto'
  const status = meta?.status
  const onClearChat = actions?.onClearChat
  const onClearChatLatest = useLatest(onClearChat)
  const isClearDisabled = actions?.isClearDisabled ?? false
  const rightSlot = actions?.rightSlot

  const statusTooltip = status?.detail ? `${status.label}: ${status.detail}` : status?.label

  const handleConfirmClear = async (): Promise<void> => {
    const clearChat = onClearChatLatest.current

    if (!clearChat) {
      return
    }

    try {
      setIsClearing(true)
      await clearChat()
      setClearDialogOpen(false)
    } catch (error) {
      const appError = AppError.from(error)
      const description =
        appError.message.trim() || tLatest.current('topBar.clearErrorFallback')

      messageLatest.current.open({
        title: tLatest.current('topBar.clearErrorTitle'),
        description,
        tone: appError.code === 'VALIDATION' || appError.code === 'NOT_FOUND' ? 'warning' : 'error',
        showClose: true,
      })
    } finally {
      setIsClearing(false)
    }
  }

  return (
    <header {...dragProps} className={styles.root}>
      <Inline className={styles.meta} gap="md">
        <Inline className={styles.titleRow} gap="sm">
          {contextControl && (
            <div
              {...noDragProps}
              className={cx(
                'noDragRegion',
                contextControlLayout === 'fill' && 'noDragRegionFill'
              )}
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
        {onClearChat && (
          <>
            
              <Button
              variant="secondary"
              size="sm"
              disabled={isClearDisabled || isClearing}
              onClick={() => setClearDialogOpen(true)}
            >
              <TrashIcon size={14} />
              {t('topBar.clear')}
            </Button>

            <Dialog
              open={clearDialogOpen}
              onOpenChange={(nextOpen) => {
                if (!isClearing) {
                  setClearDialogOpen(nextOpen)
                }
              }}
            >
              <DialogContent
                showClose={!isClearing}
                className={styles.confirmDialog}
                onInteractOutside={(event) => {
                  event.preventDefault()
                }}
              >
                <DialogHeader>
                  <DialogTitle>{t('topBar.clearDialogTitle')}</DialogTitle>
                  <DialogDescription>{t('topBar.clearDialogDescription')}</DialogDescription>
                </DialogHeader>

                <DialogFooter>
                  
                    <Button
                    variant="outline"
                    size="sm"
                    disabled={isClearing}
                    onClick={() => setClearDialogOpen(false)}
                  >
                    {t('common.cancel')}
                  </Button>
                    <Button
                    variant="outline"
                    size="sm"
                    className={styles.clearConfirmButton}
                    disabled={isClearDisabled || isClearing}
                    onClick={() => {
                      void handleConfirmClear()
                    }}
                  >
                    {isClearing && <SpinnerGapIcon size={14} className={styles.statusSpinIcon} />}
                    {isClearing ? t('topBar.clearPendingAction') : t('topBar.clearConfirmAction')}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </>
        )}
        {rightSlot}
      </Inline>
    </header>
  )
}
