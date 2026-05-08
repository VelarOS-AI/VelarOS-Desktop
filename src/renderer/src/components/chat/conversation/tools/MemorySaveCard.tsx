import { useState, type ReactElement } from 'react'
import { DatabaseIcon } from '@phosphor-icons/react'
import type { ContentBlock } from '@shared/types'
import { Button, Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui'
import { KIND_KEYS, formatDateTime } from '@/components/business/memory'
import { useI18n } from '@/i18n'
import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

export function MemorySaveCard({
  block,
}: {
  block: Extract<ContentBlock, { type: 'memory-save-card' }>
}): ReactElement {
  const { locale, t } = useI18n()
  const [open, setOpen] = useState(false)
  const memory = block.memory
  const kindLabel = t(KIND_KEYS[memory.kind])
  const savedAt = formatDateTime(locale, block.savedAt)

  return (
    <>
      <div className={styles.memorySaveCard}>
        <div className={styles.memorySaveIcon} aria-hidden="true">
          <DatabaseIcon size={17} weight="duotone" />
        </div>
        <div className={styles.memorySaveBody}>
          <div className={styles.memorySaveTitle}>{t('chat.memoryCardTitle')}</div>
          <div className={styles.memorySaveDescription}>{t('chat.memoryCardDescription')}</div>
          <div className={styles.memorySaveName}>{memory.title}</div>
          {memory.summary ? <div className={styles.memorySaveSummary}>{memory.summary}</div> : null}
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={styles.memorySaveButton}
          onClick={() => setOpen(true)}
        >
          {t('chat.memoryCardOpen')}
        </Button>
      </div>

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
            {memory.summary ? (
              <div>
                <div className={styles.memorySaveDialogLabel}>{t('chat.memoryCardSummary')}</div>
                <div className={styles.memorySaveDialogValue}>{memory.summary}</div>
              </div>
            ) : null}
            {memory.source ? (
              <div>
                <div className={styles.memorySaveDialogLabel}>{t('chat.memoryCardSource')}</div>
                <div className={styles.memorySaveDialogValue}>{memory.source}</div>
              </div>
            ) : null}
            {memory.tags.length ? (
              <div>
                <div className={styles.memorySaveDialogLabel}>{t('chat.memoryCardTags')}</div>
                <div className={styles.memorySaveTagRow}>
                  {memory.tags.map((tag) => (
                    <span key={tag} className={styles.memorySaveTag}>
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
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
