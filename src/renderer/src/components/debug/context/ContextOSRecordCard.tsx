import type { ReactElement, ReactNode } from 'react'

import { Text } from '@velaros/ui/primitives/display/Text'

import styles from '@/styles/components/debug/panel/ContextOSPanel.module.css'

interface ContextOSRecordCardProps {
  title: string
  badge?: LooseOptional<string>
  meta?: LooseOptional<string>
  summary?: LooseOptional<string>
  path?: LooseOptional<string>
  excerpt?: LooseOptional<string>
  actions?: ReactNode
  children?: ReactNode
}

export function ContextOSRecordCard({
  title,
  badge,
  meta,
  summary,
  path,
  excerpt,
  actions,
  children,
}: ContextOSRecordCardProps): ReactElement {
  return (
    <div className={styles.recordCard}>
      <div className={styles.recordHeader}>
        <Text className={styles.recordTitle}>{title}</Text>
        {badge ? <Text className={styles.recordBadge}>{badge}</Text> : null}
      </div>
      {meta ? <Text className={styles.recordMeta}>{meta}</Text> : null}
      {path ? <Text className={styles.recordPath}>{path}</Text> : null}
      {summary ? <Text className={styles.recordSummary}>{summary}</Text> : null}
      {excerpt ? <pre className={styles.recordExcerpt}>{excerpt}</pre> : null}
      {children}
      {actions ? <div className={styles.actionRow}>{actions}</div> : null}
    </div>
  )
}
