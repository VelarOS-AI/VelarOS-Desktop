import { useMemo, useState, type ReactElement } from 'react'
import { ArrowBendDownLeftIcon } from '@phosphor-icons/react'
import type { ChatMessage } from '@shared/types'
import { ImagePreviewDialog, Paragraph, Text } from '@velaros/ui-foundation'
import { useImagePreviewDialogMessages } from '@hooks/ui/useImagePreviewDialogMessages'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@utils/style/style.utils'
import {
  MessageCopyButton,
  MessageRewindButton,
  MessageTimestamp,
} from '@components/chat/conversation/actions/MessageBubbleActions'
import { UserAttachmentGallery } from '@components/chat/conversation/bubbles/UserAttachmentGallery'
import { buildPreviewItems, extractMessageText } from '@components/chat/conversation/models/messageBubbleRenderModel'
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
          {isGuidedInput && (
            <div className={styles.guidedInputLabel} title={t('chat.guidedConversation')}>
              <ArrowBendDownLeftIcon
                size={14}
                mirrored
                className={styles.guidedInputIcon}
                aria-hidden="true"
              />
              <Text>{t('chat.guidedConversation')}</Text>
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
