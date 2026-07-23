import { type CSSProperties, type ReactElement } from 'react'

import { isPresent } from '@velaros/core'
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
  /** 节点时间戳（ms），用于按时间段着色；缺省则用调色板的最新段颜色。 */
  timestamp?: LooseOptional<number>
  /** 定点特殊节点（如 HEAD/当前版本），渲染成靶心样式。 */
  special?: boolean
  /** 可选徽标（如 Git refs：`HEAD -> main`），渲染在主标题前。 */
  badges?: LooseOptional<string[]>
}

/** 时间段分档：当天 / 近一周 / 近一月 / 更早。 */
export type HistoryTimelineBucket = 'today' | 'week' | 'month' | 'older'

/** 每个时间段对应的节点颜色（任意合法 CSS 颜色，含 var(...)）。 */
export type HistoryTimelinePalette = Record<HistoryTimelineBucket, string>

const DEFAULT_TIMELINE_PALETTE: HistoryTimelinePalette = {
  today: 'var(--status-violet)',
  week: 'var(--status-blue)',
  month: 'var(--status-green)',
  older: 'var(--muted-foreground)',
}

const DAY_MS = 86_400_000

function resolveTimelineBucket(timestamp: number, now: number): HistoryTimelineBucket {
  const diff = now - timestamp
  if (diff < DAY_MS) return 'today'
  if (diff < 7 * DAY_MS) return 'week'
  if (diff < 30 * DAY_MS) return 'month'
  return 'older'
}

interface HistoryTimelineProps {
  items: HistoryTimelineItem[]
  selectedId: Nullable<string>
  onSelect: (id: string) => void
  /** 覆盖默认时间段配色（可只传部分档）。 */
  palette?: Partial<HistoryTimelinePalette>
}

/**
 * 竖向时间线（JetBrains git-graph 风格）：一条连接线串起若干节点，节点按时间段着色，
 * 定点位置（special）渲染成靶心。用于历史面板左侧的版本导航。
 */
export function HistoryTimeline({
  items,
  selectedId,
  onSelect,
  palette,
}: HistoryTimelineProps): ReactElement {
  const now = Date.now()
  const colors: HistoryTimelinePalette = { ...DEFAULT_TIMELINE_PALETTE, ...palette }

  return (
    <ol className={styles.historyTimeline}>
      {items.map((item) => {
        const color = isPresent(item.timestamp)
          ? colors[resolveTimelineBucket(item.timestamp, now)]
          : DEFAULT_TIMELINE_PALETTE.today

        return (
          <li
            key={item.id}
            className={styles.historyTimelineItem}
            style={{ '--timeline-node-color': color } as CSSProperties}
          >
            <button
              type="button"
              className={styles.historyTimelineRow}
              data-active={selectedId === item.id}
              onClick={() => onSelect(item.id)}
            >
              <span className={styles.historyTimelineRail} aria-hidden>
                <span
                  className={styles.historyTimelineDot}
                  data-special={item.special ? 'true' : undefined}
                />
              </span>
              <span className={styles.historyTimelineBody}>
                <span className={styles.historyTimelinePrimaryRow}>
                  {item.badges?.map((badge) => (
                    <span key={badge} className={styles.historyTimelineBadge}>
                      {badge}
                    </span>
                  ))}
                  <Text truncate className={styles.historyTimelinePrimary}>
                    {item.title}
                  </Text>
                </span>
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
        )
      })}
    </ol>
  )
}
