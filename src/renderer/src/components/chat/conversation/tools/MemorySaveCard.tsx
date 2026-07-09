import { memo, type ReactElement } from 'react'
import { DatabaseIcon, EyeIcon, SpinnerGapIcon, TrashIcon } from '@phosphor-icons/react'

import { isMemoryKind } from '@velaros/core/constants/storage'
import { type ContentBlock } from '@velaros/core/types'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@velaros/ui/primitives/overlays/Dialog'

import { ActionCardIconButton, InteractionSuggestionCard } from '@components/business/chat'
import { formatDateTime, KIND_KEYS } from '@components/business/memory'
import { ToolActivityDisclosure } from '@components/chat/conversation/tools/MessageToolActivity'
import { useMemorySaveCardViewModel } from '@hooks/chat/messages/useMemorySaveCardViewModel'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

function MemorySaveCardInner({
  block,
}: {
  block: Extract<ContentBlock, { type: 'memory-save-card' }>
}): Nullable<ReactElement> {
  const { locale, t } = useI18n()
  const memory = block.memory
  const { open, setOpen, isDeleting, isDeleted, deleteMemory } = useMemorySaveCardViewModel({
    memoryId: memory.id,
    memoryTitle: memory.title,
  })
  const kindLabel = isMemoryKind(memory.kind) ? t(KIND_KEYS[memory.kind]) : String(memory.kind)
  const savedAt = formatDateTime(locale, block.savedAt)
  const detail = memory.summary ? `${memory.title} · ${memory.summary}` : memory.title

  if (isDeleted) return null

  return (
    <>
      <ToolActivityDisclosure label={t('chat.memoryCardTitle')}>
        <InteractionSuggestionCard
          tone="success"
          icon={<DatabaseIcon size={17} weight="duotone" />}
          title={t('chat.memoryCardTitle')}
          description={detail}
          actions={
            <>
              <ActionCardIconButton
                label={t('chat.memoryCardOpen')}
                disabled={isDeleting}
                onClick={() => setOpen(true)}
              >
                <EyeIcon size={15} />
              </ActionCardIconButton>
              <ActionCardIconButton
                label={isDeleting ? t('chat.memoryCardDeleting') : t('chat.memoryCardDelete')}
                tone="danger"
                disabled={isDeleting}
                onClick={deleteMemory}
              >
                {isDeleting ? <SpinnerGapIcon size={15} /> : <TrashIcon size={15} />}
              </ActionCardIconButton>
            </>
          }
        />
      </ToolActivityDisclosure>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('chat.memoryCardDialogTitle')}</DialogTitle>
          </DialogHeader>
          <div className={styles.memorySaveDialogBody}>
            <div>
              <div className={styles.memorySaveDialogLabel}>{t('chat.memoryCardKind')}</div>
              <div className={styles.memorySaveDialogValue}>{kindLabel}</div>
            </div>
            <div>
              <div className={styles.memorySaveDialogLabel}>{t('memory.fieldTitle')}</div>
              <div className={styles.memorySaveDialogValue}>{memory.title}</div>
            </div>
            {!!memory.summary && (
              <div>
                <div className={styles.memorySaveDialogLabel}>{t('chat.memoryCardSummary')}</div>
                <div className={styles.memorySaveDialogValue}>{memory.summary}</div>
              </div>
            )}
            {!!memory.source && (
              <div>
                <div className={styles.memorySaveDialogLabel}>{t('chat.memoryCardSource')}</div>
                <div className={styles.memorySaveDialogValue}>{memory.source}</div>
              </div>
            )}
            {!memory.tags.isEmpty && (
              <div>
                <div className={styles.memorySaveDialogLabel}>{t('chat.memoryCardTags')}</div>
                <div className={styles.memorySaveTagRow}>
                  {memory.tags.map((tag) => (
                    <Text key={tag} className={styles.memorySaveTag}>
                      {tag}
                    </Text>
                  ))}
                </div>
              </div>
            )}
            <div>
              <div className={styles.memorySaveDialogLabel}>{t('chat.memoryCardSavedAt')}</div>
              <div className={styles.memorySaveDialogValue}>{savedAt}</div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

export const MemorySaveCard = memo(MemorySaveCardInner)
MemorySaveCard.displayName = 'MemorySaveCard'
