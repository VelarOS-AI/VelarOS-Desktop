import { memo, useMemo, type CSSProperties, type ReactElement, type ReactNode } from 'react'
import {
  Badge,
  type BadgeProps,
  type DataTableColumn,
  type DataTablePaginationConfig,
  type DataTableRowSelection,
} from '@velaros/ui-foundation'
import { BusinessDataTable } from '@velaros/ui-velar'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@utils/style/style.utils'
import styles from '@/styles/components/business/memory/MemoryRecordList.module.css'

export type MemoryRecordListPillTone =
  | 'kind-session'
  | 'kind-user'
  | 'kind-project'
  | 'kind-task'
  | 'index-pending'
  | 'index-partial'
  | 'index-failed'
  | 'archived'

export interface MemoryRecordListBadge {
  id: string
  label: ReactNode
  variant?: BadgeProps['variant']
  /** Colored pill in the memory table; overrides flat Badge fill */
  pillTone?: MemoryRecordListPillTone
}

export interface MemoryRecordListItem {
  id: string
  title: ReactNode
  summary: ReactNode
  badges?: MemoryRecordListBadge[]
  footerItems?: ReactNode[]
  sortTitle: string
  sortUpdatedAt: number
  archived: boolean
}

export interface MemoryRecordListProps {
  items: MemoryRecordListItem[]
  selectedId?: string | null
  emptyLabel: ReactNode
  loading?: boolean
  loadingSlot?: ReactNode
  className?: string
  headerSlot?: ReactNode
  /** Toolbar row directly above the table (e.g. column filters). */
  tableToolbar?: ReactNode
  pagination?: DataTablePaginationConfig
  scrollableBody?: boolean
  /** Max height of the table scroll area (px or CSS length). Use with `scrollableBody` for in-table body scroll. */
  bodyMaxHeight?: number | string
  /** Flat table: no outer/cell borders, vertically centered rows, slightly taller cells. */
  borderless?: boolean
  /** Merged onto the list root wrapper (e.g. flex sizing inside a capped region). */
  rootStyle?: CSSProperties
  rowSelection?: DataTableRowSelection<MemoryRecordListItem>
  onSelect: (id: string) => void
}

function memoryPillClass(tone: MemoryRecordListPillTone | undefined): string | undefined {
  if (!tone) {
    return undefined
  }
  switch (tone) {
    case 'kind-session':
      return styles.memoryTagKindSession
    case 'kind-user':
      return styles.memoryTagKindUser
    case 'kind-project':
      return styles.memoryTagKindProject
    case 'kind-task':
      return styles.memoryTagKindTask
    case 'index-pending':
      return styles.memoryTagIndexPending
    case 'index-partial':
      return styles.memoryTagIndexPartial
    case 'index-failed':
      return styles.memoryTagIndexFailed
    case 'archived':
      return styles.memoryTagArchived
    default:
      return undefined
  }
}
function MemoryRecordListImpl({
  items,
  selectedId,
  emptyLabel,
  loading,
  loadingSlot,
  className,
  headerSlot,
  tableToolbar,
  pagination,
  scrollableBody = false,
  bodyMaxHeight,
  borderless = false,
  rootStyle,
  rowSelection,
  onSelect,
}: MemoryRecordListProps): ReactElement {
  const { t, locale } = useI18n()

  const columns = useMemo<DataTableColumn<MemoryRecordListItem>[]>(
    () => [
      {
        key: 'memory',
        title: t('memory.tableColumnMemory'),
        width: '38%',
        minWidth: 88,
        ellipsis: true,
        sortable: true,
        sorter: (a, b) => a.sortTitle.localeCompare(b.sortTitle, locale, { sensitivity: 'base' }),
        render: (item) => (
          <div className={styles.cellStack}>
            <p className={styles.cellTitle}>{item.title}</p>
            <p className={styles.cellSummary}>{item.summary}</p>
          </div>
        ),
      },
      {
        key: 'labels',
        title: t('memory.tableColumnLabels'),
        width: '36%',
        minWidth: 120,
        render: (item) =>
          !!item.badges?.length ? (
            <div className={styles.badgeWrap}>
              {item.badges.map((badge) => (
                <Badge
                  key={badge.id}
                  variant={badge.variant ?? 'secondary'}
                  className={StyleUtils.cx(styles.memoryTag, memoryPillClass(badge.pillTone))}
                >
                  {badge.label}
                </Badge>
              ))}
            </div>
          ) : (
            <span className={styles.cellMuted}>—</span>
          ),
      },
      {
        key: 'info',
        title: t('memory.updatedAt'),
        width: '14%',
        minWidth: 68,
        align: 'left',
        sortable: true,
        defaultSortOrder: 'desc',
        sorter: (a, b) => a.sortUpdatedAt - b.sortUpdatedAt,
        render: (item) =>
          !!item.footerItems?.length ? (
            <div className={styles.footerStack}>
              {item.footerItems.map((footerItem, index) => (
                <span key={index} className={styles.footerLine}>
                  {footerItem}
                </span>
              ))}
            </div>
          ) : (
            <span className={styles.cellMuted}>—</span>
          ),
      },
    ],
    [locale, t]
  )

  return (
    <div
      data-business-memory-record-list
      className={StyleUtils.cx(styles.root, scrollableBody && styles.rootFill, className)}
      style={rootStyle}
    >
      <BusinessDataTable
        columns={columns}
        data={items}
        getRowKey={(item) => item.id}
        emptySlot={emptyLabel}
        loading={loading}
        loadingSlot={loadingSlot}
        headerSlot={headerSlot}
        tableToolbar={tableToolbar}
        pagination={pagination}
        scrollableBody={scrollableBody}
        bodyMaxHeight={bodyMaxHeight}
        borderless={borderless}
        rowSelection={rowSelection}
        selectedRowKey={selectedId}
        onRowClick={(item) => onSelect(item.id)}
        defaultSort={{ columnKey: 'info', order: 'desc' }}
        size="sm"
      />
    </div>
  )
}

export const MemoryRecordList = memo(MemoryRecordListImpl)
MemoryRecordList.displayName = 'MemoryRecordList'
