import { DatabaseIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils/style/style.utils'
import type { ReactElement } from 'react'

import { Disclosure, Text } from '@velaros/ui-foundation'

import type { RecalledMemoryTrace } from '@shared/types'
import { formatDateTime } from '@components/business/memory'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/conversation/cards/MemoryRecallGroup.module.css'

const cx = StyleUtils.bindCx(styles)

export function MemoryRecallGroup({
  memories,
  variant = 'default',
}: {
  memories: RecalledMemoryTrace[]
  variant?: 'default' | 'side'
}): Nullable<ReactElement> {
  const { locale, t } = useI18n()

  if (memories.isEmpty) {
    return null
  }

  return (
    <section
      className={cx('root', variant === 'side' && 'rootSide')}
      aria-label={t('chat.recalledMemoryGroupTitle')}
    >
      <Disclosure
        className={styles.group}
        surface="muted"
        tone="neutral"
        defaultOpen
        showDot={false}
        title={t('chat.recalledMemoryGroupTitle')}
        description={t('chat.recalledMemoryGroupDescription')}
        meta={t('chat.recalledMemoryGroupMeta', { count: memories.length })}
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
            const excerpt = memory.excerpt || memory.summary || t('chat.recalledMemoryEmptySummary')

            return (
              <article key={`${memory.sourceRole}:${memory.id}`} className={styles.memoryCard}>
                <div className={styles.memoryIcon} aria-hidden="true">
                  <DatabaseIcon size={16} weight="duotone" />
                </div>
                <div className={styles.memoryBody}>
                  <div className={styles.memoryHeader}>
                    <Text className={styles.memoryTitle}>{memory.title}</Text>
                    <div className={styles.memoryBadges}>
                      <span className={styles.memoryBadge}>{sourceRoleLabel}</span>
                      <span className={styles.memoryBadge}>{memory.kind}</span>
                    </div>
                  </div>
                  <Text className={styles.memoryExcerpt}>{excerpt}</Text>
                  <div className={styles.memoryMeta}>
                    {scoreLabel ? <Text>{scoreLabel}</Text> : null}
                    {updatedAt ? <Text>{updatedAt}</Text> : null}
                    {memory.tags.slice(0, 4).map((tag) => (
                      <Text key={tag}>#{tag}</Text>
                    ))}
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      </Disclosure>
    </section>
  )
}
