import type { ReactElement, ReactNode } from 'react'

import { Text } from '@velaros/ui/primitives/display/Text'

import styles from '@/styles/components/debug/panel/ContextOSPanel.module.css'

export interface ContextOSMetricItem {
  label: string
  value: ReactNode
  detail?: LooseOptional<string>
  status?: ReactNode
}

interface ContextOSMetricGridProps {
  items: ContextOSMetricItem[]
}

export function ContextOSMetricGrid({ items }: ContextOSMetricGridProps): ReactElement {
  return (
    <div className={styles.metricGrid}>
      {items.map((item) => (
        <div key={item.label} className={styles.metricCard}>
          <div className={styles.metricHeader}>
            <Text className={styles.metricLabel}>{item.label}</Text>
            {item.status ?? null}
          </div>
          <div className={styles.metricValue}>{item.value}</div>
          {item.detail ? <Text className={styles.metricDetail}>{item.detail}</Text> : null}
        </div>
      ))}
    </div>
  )
}
