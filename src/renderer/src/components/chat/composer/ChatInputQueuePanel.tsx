import React, { memo, useEffect, useState } from 'react'
import {
  ArrowBendDownLeftIcon,
  ArrowBendDownRightIcon,
  ArrowUpIcon,
  CheckIcon,
  PencilSimpleIcon,
  TrashIcon,
  XIcon,
} from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Textarea } from '@velaros/ui/primitives/forms/Textarea'

import { ChatComposerInputMaxChars } from '@utils/chat/chatComposerLimits'
import {
  type QueuedDraftDropPlacement,
  resolveQueuedDraftDragMoves,
} from '@utils/chat/chatInputQueueReorder.utils'
import { StyleUtils } from '@utils/style/style.utils'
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
const QueuedDraftDragMimeType = 'application/x-velaros-queued-draft'

export const ChatInputQueuePanel = memo(function ChatInputQueuePanel({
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
  const [draggedQueuedDraftId, setDraggedQueuedDraftId] = useState<Nullable<string>>(null)
  const [dragOverQueuedDraft, setDragOverQueuedDraft] =
    useState<Nullable<{ id: string; placement: QueuedDraftDropPlacement }>>(null)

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

  function clearQueuedDraftDragState(): void {
    setDraggedQueuedDraftId(null)
    setDragOverQueuedDraft(null)
  }

  function resolveDropPlacement(event: React.DragEvent<HTMLElement>): QueuedDraftDropPlacement {
    const bounds = event.currentTarget.getBoundingClientRect()
    return event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after'
  }

  function handleQueuedDraftDrop(event: React.DragEvent<HTMLDivElement>, targetId: string): void {
    if (!onQueuedDraftMove) return

    event.preventDefault()
    const draggedId =
      draggedQueuedDraftId || toNullable(event.dataTransfer.getData(QueuedDraftDragMimeType))
    if (!draggedId) {
      clearQueuedDraftDragState()
      return
    }

    const queuedDraftIds: string[] = []
    for (const queuedDraft of queuedDrafts) {
      queuedDraftIds.push(queuedDraft.id)
    }
    const placement = resolveDropPlacement(event)
    const moves = resolveQueuedDraftDragMoves(queuedDraftIds, draggedId, targetId, placement)
    for (const move of moves) {
      onQueuedDraftMove(move.id, move.direction)
    }
    clearQueuedDraftDragState()
  }

  function formatQueuedDraftText(item: ChatInputQueuedDraft): string {
    const text = item.value.trim()

    if (!text.isBlank) return text

    const firstVirtualPasteReference = item.virtualPasteReferences?.[0]
    if (firstVirtualPasteReference) return `${firstVirtualPasteReference.id}: ${firstVirtualPasteReference.title}`

    if (!item.files.isEmpty) {
      let fileSummary = ''
      for (const file of item.files) {
        fileSummary = fileSummary ? `${fileSummary}, ${file.name}` : file.name
      }

      return fileSummary
    }

    return t('chat.composerQueueEmptyDraft')
  }

  function renderQueuedDraftStatus(index: number): string {
    if (index !== 0) return t('chat.composerQueueQueued')

    return isQueueDraining
      ? t('chat.composerQueueDispatching')
      : isStreaming
        ? t('chat.composerQueueWaiting')
        : t('chat.composerQueueNext')
  }

  if (!queuedDrafts.length) return null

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
          const isItemDraining = isQueueDraining && isFirst
          const displayText = formatQueuedDraftText(item)
          const isItemDragging = draggedQueuedDraftId === item.id
          const dropPlacement =
            dragOverQueuedDraft?.id === item.id && draggedQueuedDraftId !== item.id
              ? dragOverQueuedDraft.placement
              : null

          return (
            <div
              key={item.id}
              className={styles.queueItem}
              data-draining={isItemDraining ? 'true' : 'false'}
              data-dragging={isItemDragging ? 'true' : 'false'}
              data-drop-edge={dropPlacement || undefined}
              onDragOver={(event) => {
                if (!onQueuedDraftMove || !draggedQueuedDraftId) return

                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                setDragOverQueuedDraft({
                  id: item.id,
                  placement: resolveDropPlacement(event),
                })
              }}
              onDragLeave={(event) => {
                const relatedTarget = event.relatedTarget
                if (relatedTarget instanceof Node && event.currentTarget.contains(relatedTarget))
                  return

                setDragOverQueuedDraft((current) => (current?.id === item.id ? null : current))
              }}
              onDrop={(event) => handleQueuedDraftDrop(event, item.id)}
            >
              <div className={styles.queueItemMain}>
                <Text className={styles.queueIndex}>
                  <ArrowBendDownRightIcon size={13} />
                </Text>
                <div className={styles.queueCopy}>
                  <Text className={styles.queueStatus}>{renderQueuedDraftStatus(index)}</Text>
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
                        <button
                          type="button"
                          className={styles.queueTextActionButton}
                          title={t('chat.composerQueueGuideNow')}
                          disabled={isItemDraining}
                          onClick={() => {
                            void onQueuedDraftGuide(item.id)
                          }}
                        >
                          <ArrowBendDownRightIcon size={13} />
                          <span>{t('chat.composerQueueGuideNow')}</span>
                        </button>
                      )}
                      {onQueuedDraftRunNow && !isStreaming && (
                        <IconButton
                          size="icon-sm"
                          className={styles.queueSendButton}
                          title={t('chat.composerQueueRunNow')}
                          label={t('chat.composerQueueRunNow')}
                          disabled={isItemDraining}
                          onClick={() => {
                            void onQueuedDraftRunNow(item.id)
                          }}
                        >
                          <ArrowUpIcon size={13} weight="bold" />
                        </IconButton>
                      )}
                      {onQueuedDraftMove && (
                        <button
                          type="button"
                          className={styles.queueDragHandle}
                          title={t('chat.composerQueueDragToMove')}
                          aria-label={t('chat.composerQueueDragToMove')}
                          draggable={!isItemDraining && queuedDrafts.length > 1}
                          disabled={isItemDraining || queuedDrafts.length < 2}
                          onDragStart={(event) => {
                            event.dataTransfer.effectAllowed = 'move'
                            event.dataTransfer.setData(QueuedDraftDragMimeType, item.id)
                            setDraggedQueuedDraftId(item.id)
                            setDragOverQueuedDraft(null)
                          }}
                          onDragEnd={clearQueuedDraftDragState}
                        >
                          <ArrowBendDownRightIcon size={13} />
                        </button>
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
})

ChatInputQueuePanel.displayName = 'ChatInputQueuePanel'
