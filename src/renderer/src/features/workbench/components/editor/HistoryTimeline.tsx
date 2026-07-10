import { type ReactElement } from 'react'

import { Text } from '@velaros/ui/primitives/display/Text'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface HistoryTimelineItem {
  id: string
  /** 主标题（提交主题 / 快照时间）。 */
  title: string
  /** 次要信息（作者），可选。 */
  subtitle?: LooseOptional<string>
  /** 尾部元信息（相对时间），可选。 */
  meta?: LooseOptional<string>
}

interface HistoryTimelineProps {
  items: HistoryTimelineItem[]
  selectedId: Nullable<string>
  onSelect: (id: string) => void
}

/** 竖向时间线：一条连接线串起若干节点，用于历史面板左侧的版本导航。 */
export function HistoryTimeline({
  items,
  selectedId,
  onSelect,
}: HistoryTimelineProps): ReactElement {
  return (
    <ol className={styles.historyTimeline}>
      {items.map((item) => (
        <li key={item.id} className={styles.historyTimelineItem}>
          <button
            type="button"
            className={styles.historyTimelineRow}
            data-active={selectedId === item.id}
            onClick={() => onSelect(item.id)}
          >
            <span className={styles.historyTimelineRail} aria-hidden>
              <span className={styles.historyTimelineDot} />
            </span>
            <span className={styles.historyTimelineBody}>
              <Text truncate className={styles.historyTimelinePrimary}>
                {item.title}
              </Text>
              {(!!item.subtitle || !!item.meta) && (
                <span className={styles.historyTimelineMetaRow}>
                  {!!item.subtitle && (
                    <Text truncate className={styles.historyTimelineSecondary}>
                      {item.subtitle}
                    </Text>
                  )}
                  {!!item.meta && (
                    <Text truncate className={styles.historyTimelineMeta}>
                      {item.meta}
                    </Text>
                  )}
                </span>
              )}
            </span>
          </button>
        </li>
      ))}
    </ol>
  )
}
