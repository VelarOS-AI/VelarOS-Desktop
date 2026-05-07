import React from 'react'
import { Disclosure } from '@/components/ui'
import { useI18n } from '@/i18n'
import { formatTraceTimestamp } from '@/utils/chatTrace.utils'
import styles from '@/styles/ChatDebugPanel.module.css'
import type { DisclosureItem } from './ChatDebug.shared'

interface ChatDebugTimelineProps {
  items: DisclosureItem[]
}

export function ChatDebugTimeline({ items }: ChatDebugTimelineProps): React.ReactElement {
  const { locale, t } = useI18n()

  if (!items.length) {
    return <p className={styles.empty}>{t('debug.noEvents')}</p>
  }

  return (
    <>
      {items.map((item, index) => {
        const toneClassName = `tone${item.tone[0].toUpperCase()}${item.tone.slice(1)}` as const

        return (
          <div key={item.id} className={styles.timelineItem}>
            <div className={styles.timelineMain}>
              <div className={styles.timelineRail} aria-hidden>
                <span className={`${styles.timelineDot} ${styles[toneClassName]}`} />
                {index < items.length - 1 && <span className={styles.timelineLine} />}
              </div>
              <div className={styles.timelineContent}>
                <div className={styles.timelineMeta}>
                  {formatTraceTimestamp(item.timestamp, locale)}
                </div>
                <Disclosure
                  className={styles.disclosure}
                  title={item.title}
                  description={item.description}
                  tone={item.tone}
                  showDot={false}
                  defaultOpen={index === items.length - 1}
                >
                  {item.content}
                </Disclosure>
              </div>
            </div>
          </div>
        )
      })}
    </>
  )
}
