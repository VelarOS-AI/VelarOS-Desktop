import { type ReactElement,useMemo, useState } from 'react'

import { ImagePreviewDialog, Paragraph, Text } from '@velaros/ui-foundation'

import type { ChatMessage } from '@shared/types'
import {
  MessageCopyButton,
  MessageRewindButton,
  MessageTimestamp,
} from '@components/chat/conversation/actions/MessageBubbleActions'
import { UserAttachmentGallery } from '@components/chat/conversation/bubbles/UserAttachmentGallery'
import {
  buildPreviewItems,
  extractMessageText,
} from '@components/chat/conversation/models/messageBubbleRenderModel'
import { useImagePreviewDialogMessages } from '@hooks/ui/useImagePreviewDialogMessages'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n/core/I18nProvider'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

const cx = StyleUtils.bindCx(styles)

export function UserMessageBubble({
  message,
  isGuidedInput = false,
  onRewindToMessage,
  canRewindToMessage = true,
}: {
  message: ChatMessage
  isGuidedInput?: boolean
  onRewindToMessage?: (messageId: string) => Promise<void>
  canRewindToMessage?: boolean
}): ReactElement {
  const { t, locale } = useI18n()
  const imagePreviewMessages = useImagePreviewDialogMessages()
  const copyText = useMemo(() => extractMessageText(message), [message])
  const imageAttachments = useMemo(
    () => message.serialized?.imageAttachments ?? [],
    [message.serialized]
  )
  const [previewOpenIndex, setPreviewOpenIndex] = useState<number | null>(null)
  const previewItems = useMemo(
    () => buildPreviewItems(message.attachments ?? [], imageAttachments),
    [imageAttachments, message.attachments]
  )
  const canShowRewindAction = !!onRewindToMessage && canRewindToMessage
  const hasUserActions = canShowRewindAction || !copyText.isBlank
  const guidanceStatus = message.guidanceStatus ?? (isGuidedInput ? 'sent' : null)
  const guidanceLabel =
    guidanceStatus === 'pending'
      ? t('chat.guidingConversation')
      : guidanceStatus === 'sent'
        ? t('chat.guidedConversation')
        : null

  return (
    <div
      className={cx('root', 'user')}
      data-message-id={message.id}
      data-message-role={message.role}
      data-guided-input={isGuidedInput ? 'true' : undefined}
    >
      <div className={styles.userRow}>
        {hasUserActions && (
          <div className={styles.userCopySlot}>
            {canShowRewindAction && (
              <MessageRewindButton
                messageId={message.id}
                disabled={!canRewindToMessage}
                onRewind={onRewindToMessage}
              />
            )}
            {!copyText.isBlank && (
              <MessageCopyButton
                text={copyText}
                label={t('chat.copyPrompt')}
                copiedLabel={t('chat.codeBlockCopied')}
              />
            )}
          </div>
        )}
        <div className={styles.userBubble}>
          {guidanceLabel && (
            <div className={styles.guidedInputLabel} title={guidanceLabel}>
              <Text>{guidanceLabel}</Text>
            </div>
          )}
          <div className={styles.userBubbleInner}>
            <UserAttachmentGallery
              attachments={message.attachments ?? []}
              imageAttachments={imageAttachments}
              previewLabel={t('chat.openImagePreview')}
              onPreviewImage={setPreviewOpenIndex}
            />
            {!copyText.isBlank && (
              <Paragraph spacing="none" className={styles.textContent}>
                {copyText}
              </Paragraph>
            )}
          </div>
        </div>
        <MessageTimestamp
          timestamp={message.timestamp}
          locale={locale}
          className={styles.userMessageTimestamp}
        />
        <ImagePreviewDialog
          items={previewItems}
          openIndex={previewOpenIndex}
          onOpenIndexChange={setPreviewOpenIndex}
          messages={imagePreviewMessages}
        />
      </div>
    </div>
  )
}
