import { type ReactElement, type ReactNode } from 'react'

import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'

import styles from '@/styles/components/business/memory/MemoryRecordList.module.css'

interface MemoryRecordListEmptyStateProps {
  title: ReactNode
  description?: ReactNode
}

export function MemoryRecordListEmptyState({
  title,
  description,
}: MemoryRecordListEmptyStateProps): ReactElement {
  return (
    <div className={styles.listEmptyCopy}>
      <Paragraph spacing="none" className={styles.listEmptyTitle}>
        {title}
      </Paragraph>
      {description ? (
        <Paragraph tone="secondary" spacing="none" className={styles.listEmptyDescription}>
          {description}
        </Paragraph>
      ) : null}
    </div>
  )
}
