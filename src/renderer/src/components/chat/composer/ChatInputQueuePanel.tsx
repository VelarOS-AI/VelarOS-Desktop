import React, { useEffect, useState } from 'react'
import {
  ArrowBendDownLeftIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  PaperPlaneRightIcon,
  PencilSimpleIcon,
  TrashIcon,
  XIcon,
} from '@phosphor-icons/react'
import { StyleUtils } from '@utils'
import type { ReactElement } from 'react'

import { IconButton, Paragraph, Text, Textarea } from '@velaros/ui-foundation'

import { ChatComposerInputMaxChars } from '@utils/chat/chatComposerLimits'
import { useI18n } from '@/i18n'

import type { ChatInputQueuedDraft } from './chatInputTypes'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

export interface ChatInputQueuePanelProps {
  queuedDrafts: ChatInputQueuedDraft[]
  isQueueDraining: boolean
  isStreaming: boolean
  onQueuedDraftMove?: (id: string, direction: 'up' | 'down') => void
  onQueuedDraftRemove?: (id: string) => void
  onQueuedDraftUpdate?: (id: string, value: string) => void
  onQueuedDraftGuide?: (id: string) => void | Promise<void>
  onQueuedDraftReturnToInput?: (id: string) => void
  onQueuedDraftRunNow?: (id: string) => void | Promise<void>
}

const cx = StyleUtils.bindCx(styles)

export function ChatInputQueuePanel({
  queuedDrafts,
  isQueueDraining,
  isStreaming,
  onQueuedDraftMove,
  onQueuedDraftRemove,
  onQueuedDraftUpdate,
  onQueuedDraftGuide,
  onQueuedDraftReturnToInput,
  onQueuedDraftRunNow,
}: ChatInputQueuePanelProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const [editingQueuedDraftId, setEditingQueuedDraftId] = useState<Nullable<string>>(null)
  const [queuedDraftEditValue, setQueuedDraftEditValue] = useState('')

  const hasQueuedDraftActions =
    !!onQueuedDraftMove ||
    !!onQueuedDraftRemove ||
    !!onQueuedDraftUpdate ||
    !!onQueuedDraftGuide ||
    !!onQueuedDraftReturnToInput ||
    !!onQueuedDraftRunNow

  useEffect(() => {
    if (
      editingQueuedDraftId &&
      !queuedDrafts.some((queuedDraft) => queuedDraft.id === editingQueuedDraftId)
    ) {
      setEditingQueuedDraftId(null)
      setQueuedDraftEditValue('')
    }
  }, [editingQueuedDraftId, queuedDrafts])

  function startEditingQueuedDraft(item: ChatInputQueuedDraft): void {
    setEditingQueuedDraftId(item.id)
    setQueuedDraftEditValue(item.value)
  }

  function cancelEditingQueuedDraft(): void {
    setEditingQueuedDraftId(null)
    setQueuedDraftEditValue('')
  }

  function saveEditingQueuedDraft(id: string): void {
    onQueuedDraftUpdate?.(id, queuedDraftEditValue)
    cancelEditingQueuedDraft()
  }

  function formatQueuedDraftText(item: ChatInputQueuedDraft): string {
    const text = item.value.trim()

    if (!text.isBlank) {
      return text
    }

    if (!item.files.isEmpty) {
      return item.files.map((file) => file.name).join(', ')
    }

    return t('chat.composerQueueEmptyDraft')
  }

  function renderQueuedDraftStatus(index: number): string {
    if (isQueueDraining && index === 0) {
      return t('chat.composerQueueDispatching')
    }

    if (index === 0) {
      return isStreaming ? t('chat.composerQueueWaiting') : t('chat.composerQueueNext')
    }

    return t('chat.composerQueueQueued')
  }

  if (!queuedDrafts.length) {
    return null
  }

  return (
    <div className={styles.queuePanel}>
      <div className={styles.queueHeader}>
        <Text className={styles.queueTitle}>{t('chat.composerQueueTitle')}</Text>
        <Text className={styles.queueCount}>
          {t('chat.composerQueueCount', { count: queuedDrafts.length })}
        </Text>
      </div>
      <div className={styles.queueList}>
        {queuedDrafts.map((item, index) => {
          const isEditing = editingQueuedDraftId === item.id
          const isFirst = index === 0
          const isLast = index === queuedDrafts.length - 1
          const isItemDraining = isQueueDraining && isFirst
          const displayText = formatQueuedDraftText(item)

          return (
            <div
              key={item.id}
              className={styles.queueItem}
              data-draining={isItemDraining ? 'true' : 'false'}
            >
              <div className={styles.queueItemMain}>
                <Text className={styles.queueIndex}>{index + 1}</Text>
                <div className={styles.queueCopy}>
                  <div className={styles.queueMetaRow}>
                    <Text className={styles.queueStatus}>{renderQueuedDraftStatus(index)}</Text>
                    {!item.files.isEmpty && (
                      <Text className={styles.queueAttachmentCount}>
                        {t('chat.composerQueueAttachmentCount', {
                          count: item.files.length,
                        })}
                      </Text>
                    )}
                  </div>
                  {isEditing ? (
                    <Textarea
                      variant="bare"
                      value={queuedDraftEditValue}
                      maxLength={ChatComposerInputMaxChars}
                      rows={2}
                      className={styles.queueEditTextarea}
                      onChange={(event) => setQueuedDraftEditValue(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          event.preventDefault()
                          cancelEditingQueuedDraft()
                          return
                        }

                        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                          event.preventDefault()
                          saveEditingQueuedDraft(item.id)
                        }
                      }}
                    />
                  ) : (
                    <Paragraph spacing="none" className={styles.queueText} title={displayText}>
                      {displayText}
                    </Paragraph>
                  )}
                </div>
              </div>

              {hasQueuedDraftActions && (
                <div className={styles.queueActions}>
                  {isEditing ? (
                    <>
                      <IconButton
                        size="icon-sm"
                        className={styles.queueActionButton}
                        title={t('chat.composerQueueSaveEdit')}
                        label={t('chat.composerQueueSaveEdit')}
                        onClick={() => saveEditingQueuedDraft(item.id)}
                      >
                        <CheckIcon size={13} weight="bold" />
                      </IconButton>
                      <IconButton
                        size="icon-sm"
                        className={styles.queueActionButton}
                        title={t('chat.composerQueueCancelEdit')}
                        label={t('chat.composerQueueCancelEdit')}
                        onClick={cancelEditingQueuedDraft}
                      >
                        <XIcon size={13} />
                      </IconButton>
                    </>
                  ) : (
                    <>
                      {onQueuedDraftGuide && isStreaming && (
                        <IconButton
                          size="icon-sm"
                          className={styles.queueActionButton}
                          title={t('chat.composerQueueGuideNow')}
                          label={t('chat.composerQueueGuideNow')}
                          disabled={isItemDraining}
                          onClick={() => {
                            void onQueuedDraftGuide(item.id)
                          }}
                        >
                          <PaperPlaneRightIcon size={13} weight="fill" />
                        </IconButton>
                      )}
                      {onQueuedDraftRunNow && !isStreaming && (
                        <IconButton
                          size="icon-sm"
                          className={styles.queueActionButton}
                          title={t('chat.composerQueueRunNow')}
                          label={t('chat.composerQueueRunNow')}
                          disabled={isItemDraining}
                          onClick={() => {
                            void onQueuedDraftRunNow(item.id)
                          }}
                        >
                          <PaperPlaneRightIcon size={13} weight="fill" />
                        </IconButton>
                      )}
                      {onQueuedDraftMove && (
                        <>
                          <IconButton
                            size="icon-sm"
                            className={styles.queueActionButton}
                            title={t('chat.composerQueueMoveUp')}
                            label={t('chat.composerQueueMoveUp')}
                            disabled={isFirst || isItemDraining}
                            onClick={() => onQueuedDraftMove(item.id, 'up')}
                          >
                            <ArrowUpIcon size={13} weight="bold" />
                          </IconButton>
                          <IconButton
                            size="icon-sm"
                            className={styles.queueActionButton}
                            title={t('chat.composerQueueMoveDown')}
                            label={t('chat.composerQueueMoveDown')}
                            disabled={isLast || isItemDraining}
                            onClick={() => onQueuedDraftMove(item.id, 'down')}
                          >
                            <ArrowDownIcon size={13} weight="bold" />
                          </IconButton>
                        </>
                      )}
                      {onQueuedDraftUpdate && (
                        <IconButton
                          size="icon-sm"
                          className={styles.queueActionButton}
                          title={t('chat.composerQueueEdit')}
                          label={t('chat.composerQueueEdit')}
                          disabled={isItemDraining}
                          onClick={() => startEditingQueuedDraft(item)}
                        >
                          <PencilSimpleIcon size={13} />
                        </IconButton>
                      )}
                      {onQueuedDraftReturnToInput && (
                        <IconButton
                          size="icon-sm"
                          className={styles.queueActionButton}
                          title={t('chat.composerQueueReturnToInput')}
                          label={t('chat.composerQueueReturnToInput')}
                          disabled={isItemDraining}
                          onClick={() => onQueuedDraftReturnToInput(item.id)}
                        >
                          <ArrowBendDownLeftIcon size={13} />
                        </IconButton>
                      )}
                      {onQueuedDraftRemove && (
                        <IconButton
                          size="icon-sm"
                          className={cx('queueActionButton', 'queueActionDanger')}
                          title={t('chat.composerQueueRemove')}
                          label={t('chat.composerQueueRemove')}
                          disabled={isItemDraining}
                          onClick={() => onQueuedDraftRemove(item.id)}
                        >
                          <TrashIcon size={13} />
                        </IconButton>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
