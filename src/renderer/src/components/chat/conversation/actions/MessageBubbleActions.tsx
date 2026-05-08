import React, { useState } from 'react'
import {
  CheckIcon,
  ClockCounterClockwiseIcon,
  DatabaseIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'
import useLockFn from 'ahooks/lib/useLockFn'
import type { AppLocale } from '@shared/types'
import { AppError } from '@shared/error'
import {
  Button,
  CopyButton,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
} from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useChatMessageMemoryActionViewModel } from '@/hooks/chat/messages/useChatMessageMemoryActionViewModel'
import { useI18n } from '@/i18n'
import {
  formatMessageCostEstimate,
  type MessageCostEstimate as MessageCostEstimateValue,
} from '@/utils/chat/messageCostEstimate.utils'
import { StyleUtils } from '@/utils/style/style.utils'
import {
  formatMessageDateTime,
  formatMessageTime,
} from '@/components/chat/conversation/models/messageBubbleRenderModel'
import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

const cx = StyleUtils.bindCx(styles)

export function MessageCopyButton({
  text,
  label,
  copiedLabel,
}: {
  text: string
  label: string
  copiedLabel: string
}): React.ReactElement | null {
  if (text.isBlank) {
    return null
  }

  return <CopyButton value={text} label={label} copiedLabel={copiedLabel} />
}

export function MessageRewindButton({
  messageId,
  disabled = false,
  onRewind,
}: {
  messageId: string
  disabled?: boolean
  onRewind?: (messageId: string) => Promise<void>
}): React.ReactElement | null {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const [open, setOpen] = useState(false)
  const [isRewinding, setIsRewinding] = useState(false)

  const handleConfirm = useLockFn(async (): Promise<void> => {
    if (!onRewind) {
      return
    }

    try {
      setIsRewinding(true)
      await onRewind(messageId)
      setOpen(false)
      message.success({
        title: t('chat.rewindSuccessTitle'),
        description: t('chat.rewindSuccessDescription'),
        duration: 2600,
      })
    } catch (error) {
      const appError = AppError.from(error)
      message.open({
        title: t('chat.rewindErrorTitle'),
        description: appError.message.trim() || t('chat.rewindErrorFallback'),
        tone: appError.code === 'VALIDATION' || appError.code === 'NOT_FOUND' ? 'warning' : 'error',
        showClose: true,
      })
    } finally {
      setIsRewinding(false)
    }
  })

  if (!onRewind || disabled) {
    return null
  }

  return (
    <>
      <IconButton
        label={t('chat.rewindToBeforeMessage')}
        variant="ghost"
        size="icon-sm"
        className={styles.messageRewindButton}
        disabled={isRewinding}
        onClick={() => setOpen(true)}
      >
        <ClockCounterClockwiseIcon size={14} />
      </IconButton>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!isRewinding) {
            setOpen(nextOpen)
          }
        }}
      >
        <DialogContent
          showClose={!isRewinding}
          onInteractOutside={(event) => {
            event.preventDefault()
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('chat.rewindDialogTitle')}</DialogTitle>
            <DialogDescription>{t('chat.rewindDialogDescription')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isRewinding}
              onClick={() => setOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isRewinding}
              onClick={() => {
                void handleConfirm()
              }}
            >
              {isRewinding && (
                <SpinnerGapIcon size={14} className={styles.assistantMemorySpinIcon} />
              )}
              {isRewinding ? t('chat.rewindPendingAction') : t('chat.rewindConfirmAction')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function MessageTimestamp({
  timestamp,
  locale,
  className,
}: {
  timestamp: number
  locale: AppLocale
  className?: string
}): React.ReactElement | null {
  const date = new Date(timestamp)

  if (!Number.isFinite(timestamp) || Number.isNaN(date.getTime())) {
    return null
  }

  const label = formatMessageTime(timestamp, locale)
  const title = formatMessageDateTime(timestamp, locale)

  return (
    <time
      className={StyleUtils.cx(styles.messageTimestamp, className)}
      dateTime={date.toISOString()}
      title={title}
    >
      {label}
    </time>
  )
}

export function MessageCostEstimate({
  estimate,
  locale,
}: {
  estimate: MessageCostEstimateValue | null
  locale: AppLocale
}): React.ReactElement | null {
  if (!estimate) {
    return null
  }

  const label = formatMessageCostEstimate(locale, estimate.usd)
  const title = `${new Intl.NumberFormat(locale).format(estimate.inputTokens)} input tokens · ${new Intl.NumberFormat(locale).format(estimate.outputTokens)} output tokens`

  return (
    <span className={styles.messageCostEstimate} title={title}>
      {label}
    </span>
  )
}

export function MessageMemoryButton({
  sessionId,
  questionMessageId,
  assistantMessageId,
  question,
  answer,
}: {
  sessionId: string
  questionMessageId: string
  assistantMessageId: string
  question: string
  answer: string
}): React.ReactElement | null {
  const memoryAction = useChatMessageMemoryActionViewModel({
    answer,
    assistantMessageId,
    question,
    questionMessageId,
    sessionId,
  })

  if (!memoryAction.isVisible) {
    return null
  }

  return (
    <IconButton
      label={memoryAction.label}
      variant="ghost"
      size="icon-sm"
      className={cx(
        'assistantMemoryButton',
        memoryAction.status === 'saving' && 'assistantMemoryButtonSaving',
        memoryAction.status === 'deleting' && 'assistantMemoryButtonSaving',
        memoryAction.status === 'saved' && 'assistantMemoryButtonSaved'
      )}
      disabled={memoryAction.isPending}
      onClick={() => {
        void memoryAction.toggleMemory()
      }}
    >
      {memoryAction.isPending ? (
        <SpinnerGapIcon size={14} className={styles.assistantMemorySpinIcon} />
      ) : memoryAction.status === 'saved' ? (
        <CheckIcon size={14} weight="bold" />
      ) : (
        <DatabaseIcon size={14} />
      )}
    </IconButton>
  )
}
