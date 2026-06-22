import { type ReactElement, useState } from 'react'
import {
  CheckIcon,
  ClockCounterClockwiseIcon,
  DatabaseIcon,
  GitBranchIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'

import { AppError } from '@velaros/core/error'
import type { AppLocale, SessionLineageContext } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton, type IconButtonPresetSize } from '@velaros/ui/primitives/buttons/IconButton'
import { Checkbox } from '@velaros/ui/primitives/forms/Checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@velaros/ui/primitives/overlays/Dialog'
import { CopyButton } from '@velaros/ui/product/buttons/CopyButton'

import {
  formatMessageDateTime,
  formatMessageTime,
} from '@components/chat/conversation/models/messageBubbleRenderModel'
import { useChatMessageMemoryActionViewModel } from '@hooks/chat/messages/useChatMessageMemoryActionViewModel'
import { useLatest, useLockFn } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import {
  formatMessageCostEstimate,
  type MessageCostEstimate as MessageCostEstimateValue,
} from '@utils/chat/messageCostEstimate.utils'
import { formatExactNumber } from '@utils/format/numberFormat.utils'
import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

const cx = StyleUtils.bindCx(styles)

const MESSAGE_ACTION_ICON_SIZE = 'icon-sm' satisfies IconButtonPresetSize

export function MessageCopyButton({
  text,
  label,
  copiedLabel,
}: {
  text: string
  label: string
  copiedLabel: string
}): Nullable<ReactElement> {
  if (text.isBlank) return null

  return (
    <CopyButton
      value={text}
      label={label}
      copiedLabel={copiedLabel}
      size={MESSAGE_ACTION_ICON_SIZE}
    />
  )
}

export function MessageRewindButton({
  messageId,
  disabled = false,
  onRewind,
  canChooseRewindFiles = false,
}: {
  messageId: string
  disabled?: boolean
  onRewind?: (messageId: string, options?: { restoreFiles?: boolean }) => Promise<void>
  canChooseRewindFiles?: boolean
}): Nullable<ReactElement> {
  const { t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [open, setOpen] = useState(false)
  const [isRewinding, setIsRewinding] = useState(false)
  const [restoreFiles, setRestoreFiles] = useState(false)
  const onRewindLatest = useLatest(onRewind)

  const handleConfirm = useLockFn(async (): Promise<void> => {
    const rewind = onRewindLatest.current

    if (!rewind) return

    try {
      setIsRewinding(true)
      await rewind(messageId, {
        restoreFiles: canChooseRewindFiles && restoreFiles,
      })
      setOpen(false)
      setRestoreFiles(false)
      messageLatest.current.success({
        title: tLatest.current('chat.rewindSuccessTitle'),
        description: tLatest.current('chat.rewindSuccessDescription'),
        duration: 2600,
      })
    } catch (error) {
      const appError = AppError.from(error)
      messageLatest.current.open({
        title: tLatest.current('chat.rewindErrorTitle'),
        description: appError.message.trim() || tLatest.current('chat.rewindErrorFallback'),
        tone: appError.code === 'VALIDATION' || appError.code === 'NOT_FOUND' ? 'warning' : 'error',
        showClose: true,
      })
    } finally {
      setIsRewinding(false)
    }
  })

  if (!onRewind || disabled) return null

  return (
    <>
      <IconButton
        label={t('chat.rewindToBeforeMessage')}
        variant="ghost"
        size={MESSAGE_ACTION_ICON_SIZE}
        shape="round"
        className={styles.messageRewindButton}
        disabled={isRewinding}
        onClick={() => {
          setRestoreFiles(false)
          setOpen(true)
        }}
      >
        <ClockCounterClockwiseIcon size={14} />
      </IconButton>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!isRewinding) {
            setOpen(nextOpen)
            if (!nextOpen) {
              setRestoreFiles(false)
            }
          }
        }}
      >
        <DialogContent
          className="velar-confirm-dialog"
          showClose={!isRewinding}
          onInteractOutside={(event) => {
            event.preventDefault()
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('chat.rewindDialogTitle')}</DialogTitle>
            <DialogDescription>{t('chat.rewindDialogDescription')}</DialogDescription>
          </DialogHeader>
          {canChooseRewindFiles ? (
            <label className={styles.rewindFileChoice}>
              <Checkbox
                size="sm"
                checked={restoreFiles}
                disabled={isRewinding}
                aria-label={t('chat.rewindDialogRestoreFiles')}
                onCheckedChange={setRestoreFiles}
              />
              <span>{t('chat.rewindDialogRestoreFiles')}</span>
            </label>
          ) : null}
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={isRewinding}
              onClick={() => setOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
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
}): Nullable<ReactElement> {
  const date = new Date(timestamp)

  if (!Number.isFinite(timestamp) || Number.isNaN(date.getTime())) return null

  const label = formatMessageTime(timestamp, locale)
  const title = formatMessageDateTime(timestamp, locale)

  return (
    <time
      className={StyleUtils.cn(cx('messageTimestamp'), className)}
      data-chat-virtual-measure-overflow="true"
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
  estimate: Nullable<MessageCostEstimateValue>
  locale: AppLocale
}): Nullable<ReactElement> {
  if (!estimate) return null

  const label = formatMessageCostEstimate(locale, estimate.usd)
  const title = `${formatExactNumber(locale, estimate.inputTokens)} input tokens · ${formatExactNumber(locale, estimate.outputTokens)} output tokens`

  return (
    <span className={styles.messageCostEstimate} title={title}>
      {label}
    </span>
  )
}

export function MessageMemoryButton({
  sessionId,
  sessionLineage,
  workspaceContextId,
  questionMessageId,
  assistantMessageId,
  question,
  answer,
}: {
  sessionId: string
  sessionLineage?: LooseOptional<SessionLineageContext>
  workspaceContextId?: LooseOptional<string>
  questionMessageId: string
  assistantMessageId: string
  question: string
  answer: string
}): Nullable<ReactElement> {
  const memoryAction = useChatMessageMemoryActionViewModel({
    answer,
    assistantMessageId,
    question,
    questionMessageId,
    sessionId,
    sessionLineage,
    workspaceContextId,
  })

  if (!memoryAction.isVisible) return null

  return (
    <IconButton
      label={memoryAction.label}
      variant="ghost"
      size={MESSAGE_ACTION_ICON_SIZE}
      shape="round"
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

export function MessageCreateBranchButton({
  label,
  disabled = false,
  onClick,
}: {
  label: string
  disabled?: boolean
  onClick: () => void
}): ReactElement {
  return (
    <IconButton
      label={label}
      variant="ghost"
      size={MESSAGE_ACTION_ICON_SIZE}
      shape="round"
      className={styles.assistantBranchButton}
      disabled={disabled}
      onClick={onClick}
    >
      <GitBranchIcon size={14} />
    </IconButton>
  )
}
