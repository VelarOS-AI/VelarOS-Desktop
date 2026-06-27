import { memo, type ReactElement, useEffect, useMemo, useState } from 'react'
import { CursorClickIcon, SignInIcon, SignpostIcon } from '@phosphor-icons/react'

import type {
  ChatAttachmentMeta,
  ChatMessage,
  SerializedImageAttachment,
} from '@velaros/core/types'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { ImagePreviewDialog } from '@velaros/ui/primitives/overlays/ImagePreviewDialog'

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
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

const cx = StyleUtils.bindCx(styles)
const EmptyAttachments: ChatAttachmentMeta[] = []
const EmptyImageAttachments: SerializedImageAttachment[] = []
const EmptyBrowserElementSelections: NonNullable<ChatMessage['browserElementSelections']> = []

function formatBrowserElementChipTitle(
  selection: NonNullable<ChatMessage['browserElementSelections']>[number],
  stepLabel: string
): string {
  let title = ''
  const appendPart = (value: LooseOptional<string>): void => {
    if (!value) return
    title = title ? `${title} · ${value}` : value
  }

  appendPart(selection.label)
  appendPart(
    selection.interactionSteps?.length ? `${selection.interactionSteps.length} ${stepLabel}` : null
  )
  appendPart(`${selection.rect.centerX},${selection.rect.centerY}`)

  return title
}

function UserMessageBubbleInner({
  message,
  isGuidedInput = false,
  onRewindToMessage,
  canRewindToMessage = true,
  canChooseRewindFiles = false,
}: {
  message: ChatMessage
  isGuidedInput?: boolean
  onRewindToMessage?: (messageId: string, options?: { restoreFiles?: boolean }) => Promise<void>
  canRewindToMessage?: boolean
  canChooseRewindFiles?: boolean
}): ReactElement {
  const { t, locale } = useI18n()
  const imagePreviewMessages = useImagePreviewDialogMessages()
  const copyText = useMemo(() => extractMessageText(message), [message])
  const attachments = message.attachments ?? EmptyAttachments
  const imageAttachments = message.serialized?.imageAttachments ?? EmptyImageAttachments
  const browserElementSelections = message.browserElementSelections ?? EmptyBrowserElementSelections
  const [previewOpenIndex, setPreviewOpenIndex] = useState<Nullable<number>>(null)
  const previewItems = useMemo(
    () => buildPreviewItems(attachments, imageAttachments),
    [attachments, imageAttachments]
  )
  useEffect(() => {
    if (!isPresent(previewOpenIndex)) return

    if (previewOpenIndex >= previewItems.length) {
      setPreviewOpenIndex(previewItems.length ? previewItems.length - 1 : null)
    }
  }, [previewItems.length, previewOpenIndex])
  const canShowRewindAction = !!onRewindToMessage && canRewindToMessage
  const hasUserActions = canShowRewindAction || !copyText.isBlank
  const guidanceStatus = message.guidanceStatus ?? (isGuidedInput ? 'sent' : null)
  const guidanceLabel =
    guidanceStatus === 'awaiting-decision'
      ? t('chat.awaitingUserDecision')
      : guidanceStatus === 'pending'
      ? t('chat.guidingConversation')
      : guidanceStatus === 'sent'
        ? t('chat.guidedConversation')
        : null
  // 该用户消息从其他工作区「转交」过来时，标注来源工作区（仿引导消息小标记）。
  const handoffLabel =
    message.handoffFromSpace === WorkspaceSpaceKind.System
      ? t('workspaceSwitchSuggestion.handoffFromSystem')
      : message.handoffFromSpace === WorkspaceSpaceKind.Browser
      ? t('workspaceSwitchSuggestion.handoffFromBrowser')
      : message.handoffFromSpace === WorkspaceSpaceKind.Project
        ? t('workspaceSwitchSuggestion.handoffFromProject')
        : null
  return (
    <div
      className={cx('root', 'user')}
      data-message-id={message.id}
      data-message-role={message.role}
      data-guided-input={optionalWhenLazy(isGuidedInput, () => 'true')}
    >
      <div className={styles.userRow}>
        {(hasUserActions || guidanceLabel || handoffLabel) && (
          <div
            className={cx(
              'userLeftMeta',
              optionalWhenLazy(guidanceLabel || handoffLabel, () => 'userLeftMetaWithGuidance')
            )}
          >
            {handoffLabel && (
              <div className={styles.guidedInputLabel} title={handoffLabel}>
                <SignInIcon size={11} weight="bold" className={styles.guidedInputLabelIcon} />
                <Text>{handoffLabel}</Text>
              </div>
            )}
            {hasUserActions && (
              <div className={styles.userCopySlot}>
                {canShowRewindAction && (
                  <MessageRewindButton
                    messageId={message.id}
                    disabled={!canRewindToMessage}
                    onRewind={onRewindToMessage}
                    canChooseRewindFiles={canChooseRewindFiles}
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
            {guidanceLabel && (
              <div className={styles.guidedInputLabel} title={guidanceLabel}>
                <SignpostIcon
                  size={11}
                  weight={guidanceStatus === 'sent' ? 'fill' : 'regular'}
                  className={styles.guidedInputLabelIcon}
                />
                <Text>{guidanceLabel}</Text>
              </div>
            )}
          </div>
        )}
        <div className={styles.userBubble}>
          <div className={styles.userBubbleInner}>
            <UserAttachmentGallery
              attachments={attachments}
              imageAttachments={imageAttachments}
              previewLabel={t('chat.openImagePreview')}
              onPreviewImage={setPreviewOpenIndex}
            />
            {!browserElementSelections.isEmpty && (
              <div className={styles.userBrowserElementList} aria-label={t('browser.pickElement')}>
                {browserElementSelections.map((selection) => (
                  <span
                    key={selection.id}
                    className={styles.userBrowserElementChip}
                    title={formatBrowserElementChipTitle(
                      selection,
                      t('browser.elementPickerSteps')
                    )}
                  >
                    <CursorClickIcon
                      size={13}
                      weight="bold"
                      className={styles.userBrowserElementIcon}
                    />
                    <span className={styles.userBrowserElementLabel}>{selection.label}</span>
                    {!!selection.interactionSteps?.length && (
                      <span className={styles.userBrowserElementMeta}>
                        {selection.interactionSteps.length} {t('browser.elementPickerSteps')}
                      </span>
                    )}
                  </span>
                ))}
              </div>
            )}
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

export const UserMessageBubble = memo(UserMessageBubbleInner)

UserMessageBubble.displayName = 'UserMessageBubble'
