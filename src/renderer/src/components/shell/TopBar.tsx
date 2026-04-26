import React, { useState } from 'react'
import {
  BugBeetleIcon,
  CheckCircleIcon,
  SpinnerGapIcon,
  TrashIcon,
  WarningCircleIcon,
  XCircleIcon,
} from '@phosphor-icons/react'
import { AppError } from '@shared/error'
import {
  BubbleTooltip,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Inline,
} from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import type { ChatStatusTone } from '@/utils/chatStatus.utils'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/TopBar.module.css'

export interface TopBarStatus {
  label: string
  detail?: string
  tone: ChatStatusTone
}

export interface TopBarMeta {
  title?: string
  contextControl?: React.ReactNode
  status?: TopBarStatus
}

export interface TopBarActions {
  onClearChat?: () => Promise<void>
  isClearDisabled?: boolean
  debug?: {
    open?: boolean
    onToggle: () => void
  }
}

interface TopBarProps {
  meta?: TopBarMeta
  actions?: TopBarActions
}

const cx = StyleUtils.bindCx(styles)
type VisibleTopBarStatusTone = Exclude<ChatStatusTone, 'idle'>

function renderStatusIcon(tone: VisibleTopBarStatusTone): React.ReactElement {
  switch (tone) {
    case 'running':
      return <SpinnerGapIcon size={16} className={styles.statusSpinIcon} weight="bold" />
    case 'success':
      return <CheckCircleIcon size={16} weight="fill" />
    case 'warning':
      return <WarningCircleIcon size={16} weight="fill" />
    case 'error':
      return <XCircleIcon size={16} weight="fill" />
  }
}

export function TopBar({ meta, actions }: TopBarProps): React.ReactElement {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const [clearDialogOpen, setClearDialogOpen] = useState(false)
  const [isClearing, setIsClearing] = useState(false)
  const title = meta?.title
  const contextControl = meta?.contextControl
  const status = meta?.status
  const onClearChat = actions?.onClearChat
  const isClearDisabled = actions?.isClearDisabled ?? false
  const debug = actions?.debug

  const statusTooltip = status?.detail ? `${status.label}: ${status.detail}` : status?.label

  const handleConfirmClear = async (): Promise<void> => {
    if (!onClearChat) {
      return
    }

    try {
      setIsClearing(true)
      await onClearChat()
      setClearDialogOpen(false)
    } catch (error) {
      const appError = AppError.from(error)
      const description = appError.message.trim() || t('topBar.clearErrorFallback')

      message.open({
        title: t('topBar.clearErrorTitle'),
        description,
        tone: appError.code === 'VALIDATION' || appError.code === 'NOT_FOUND' ? 'warning' : 'error',
        showClose: true,
      })
    } finally {
      setIsClearing(false)
    }
  }

  return (
    <header className={styles.root}>
      <Inline className={styles.meta} gap="md">
        <Inline className={styles.titleRow} gap="sm">
          {contextControl}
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
                  <span className={styles.statusTooltipLabel}>{status.label}</span>
                  {status.detail && (
                    <>
                      <span className={styles.statusTooltipSeparator} aria-hidden="true" />
                      <span className={styles.statusTooltipDetail}>{status.detail}</span>
                    </>
                  )}
                </div>
              }
            >
              <span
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

      <Inline className={styles.actions} gap="sm">
        {onClearChat && (
          <>
            <Button
              type="button"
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
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isClearing}
                    onClick={() => setClearDialogOpen(false)}
                  >
                    {t('common.cancel')}
                  </Button>
                  <Button
                    type="button"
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

        {debug?.onToggle && (
          <IconButton
            label={t('topBar.debugView')}
            size="icon-sm"
            className={cx('debugButton', debug.open && 'debugButtonOpen')}
            onClick={debug.onToggle}
          >
            <BugBeetleIcon size={14} />
          </IconButton>
        )}
      </Inline>
    </header>
  )
}
