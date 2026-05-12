import { memo, useMemo, type CSSProperties, type ReactElement, type ReactNode } from 'react'
import { Badge, BusinessDataTable, type DataTableColumn, type DataTablePaginationConfig, type DataTableRowSelection } from '@/components/ui'
import type { BadgeProps } from '@/components/ui'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/components/business/memory/MemoryRecordList.module.css'

export interface MemoryRecordListBadge {
  id: string
  label: ReactNode
  variant?: BadgeProps['variant']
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

function memoryBadgeClass(badge: MemoryRecordListBadge): string | undefined {
  if (badge.id === 'kind') {
    return styles.memoryTagKind
  }
  if (badge.id === 'archived') {
    return styles.memoryTagArchived
  }
  if (badge.id === 'index-status') {
    return badge.variant === 'destructive' ? styles.memoryTagDanger : styles.memoryTagStatus
  }
  return undefined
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
                  className={StyleUtils.cx(styles.memoryTag, memoryBadgeClass(badge))}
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
        selectedRowKey={selectedId ?? undefined}
        onRowClick={(item) => onSelect(item.id)}
        defaultSort={{ columnKey: 'info', order: 'desc' }}
        size="sm"
      />
    </div>
  )
}

export const MemoryRecordList = memo(MemoryRecordListImpl)
MemoryRecordList.displayName = 'MemoryRecordList'
