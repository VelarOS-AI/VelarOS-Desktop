import { type KeyboardEvent, memo, type ReactElement } from 'react'
import { DatabaseIcon } from '@phosphor-icons/react'

import type { RecalledMemoryTrace } from '@velaros/core/types'
import { Text } from '@velaros/ui/primitives/display/Text'

import { InteractionSuggestionCard } from '@components/business/chat'
import { formatDateTime } from '@components/business/memory'
import { ToolActivityDisclosure } from '@components/chat/conversation/tools/MessageToolActivity'
import { formatRecalledMemoryCardTitle } from '@utils/chat/memoryRecallPresentation.utils'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/conversation/cards/MemoryRecallGroup.module.css'

const cx = StyleUtils.bindCx(styles)

function MemoryRecallGroupInner({
  memories,
  onOpenMemory,
  variant = 'default',
}: {
  memories: RecalledMemoryTrace[]
  onOpenMemory?: (memory: RecalledMemoryTrace) => void
  variant?: 'default' | 'side'
}): Nullable<ReactElement> {
  const { locale, t } = useI18n()

  if (memories.isEmpty) return null

  return (
    <section
      className={cx('root', variant === 'side' && 'rootSide')}
      aria-label={t('chat.recalledMemoryGroupTitle')}
    >
      <div className={styles.group}>
        <ToolActivityDisclosure
          label={t('chat.recalledMemoryGroupLabel', { count: memories.length })}
        >
          <div className={styles.cardList}>
            {memories.map((memory) => {
              const sourceRoleLabel =
                memory.sourceRole === 'project'
                  ? t('chat.recalledMemorySourceProject')
                  : memory.sourceRole === 'task'
                    ? t('chat.recalledMemorySourceTask')
                    : t('chat.recalledMemorySourceSession')
              const updatedAt = memory.updatedAt ? formatDateTime(locale, memory.updatedAt) : null
              const scoreLabel = isNumber(memory.score)
                ? t('chat.recalledMemoryScore', { score: memory.score.toFixed(2) })
                : null
              const excerpt =
                memory.excerpt || memory.summary || t('chat.recalledMemoryEmptySummary')
              const displayTitle = formatRecalledMemoryCardTitle(memory.title, sourceRoleLabel)
              const openMemory = (): void => {
                onOpenMemory?.(memory)
              }
              const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
                if (event.key !== 'Enter' && event.key !== ' ') return

                event.preventDefault()
                openMemory()
              }

              return (
                <InteractionSuggestionCard
                  key={`${memory.sourceRole}:${memory.id}`}
                  className={styles.memoryCard}
                  data-clickable={onOpenMemory ? 'true' : 'false'}
                  icon={<DatabaseIcon size={17} weight="duotone" />}
                  iconClassName={styles.memoryIcon}
                  title={displayTitle}
                  description={excerpt}
                  role="button"
                  tabIndex={0}
                  aria-label={t('chat.recalledMemoryOpen', { title: displayTitle })}
                  onClick={openMemory}
                  onKeyDown={handleKeyDown}
                  actions={
                    <div className={styles.memoryAside}>
                      <div className={styles.memoryBadges}>
                        <span className={styles.memoryBadge}>{sourceRoleLabel}</span>
                      </div>
                      {updatedAt ? <Text className={styles.memoryDate}>{updatedAt}</Text> : null}
                    </div>
                  }
                >
                  {scoreLabel ? (
                    <div className={styles.memoryMeta}>
                      <Text>{scoreLabel}</Text>
                    </div>
                  ) : null}
                </InteractionSuggestionCard>
              )
            })}
          </div>
        </ToolActivityDisclosure>
      </div>
    </section>
  )
}

export const MemoryRecallGroup = memo(MemoryRecallGroupInner)
MemoryRecallGroup.displayName = 'MemoryRecallGroup'
