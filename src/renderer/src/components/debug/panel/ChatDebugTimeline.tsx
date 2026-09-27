import { CaretDownIcon } from '@phosphor-icons/react'
import type { ReactElement, ReactNode } from 'react'

import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'

import { useI18n } from '@/i18n'
import { type ChatTraceTone, formatTraceTimestamp } from '@/utils/chat/chatTrace.utils'

import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'

interface ChatDebugTimelineItem {
  id: string
  timestamp: number
  tone: ChatTraceTone
  title: string
  description?: string
  content: ReactNode
}

interface ChatDebugTimelineProps {
  items: ChatDebugTimelineItem[]
}

export function ChatDebugTimeline({ items }: ChatDebugTimelineProps): ReactElement {
  const { locale } = useI18n()

  if (!items.length)
    return (
      <Paragraph spacing="none" className={styles.empty}>
        —
      </Paragraph>
    )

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
                <details className={styles.turnDetails} open={index === items.length - 1}>
                  <summary className={styles.turnSummary}>
                    <div className={styles.turnSummaryCopy}>
                      <div className={styles.turnTitle}>{item.title}</div>
                      {!!item.description && (
                        <div className={styles.turnDescription}>{item.description}</div>
                      )}
                    </div>
                    <CaretDownIcon size={14} className={styles.turnCaret} />
                  </summary>
                  <div className={styles.turnBody}>{item.content}</div>
                </details>
              </div>
            </div>
          </div>
        )
      })}
    </>
  )
}
