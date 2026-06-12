import { type CSSProperties, memo, type ReactElement, type ReactNode, useMemo } from 'react'
import { DatabaseIcon } from '@phosphor-icons/react'

import { type BadgeProps } from '@velaros/ui/primitives/display/Badge'
import { Badge } from '@velaros/ui/primitives/display/Badge'
import { type DataTableColumn, type DataTablePaginationConfig, type DataTableRowSelection } from '@velaros/ui/primitives/layout/DataTable'
import { BusinessDataTable } from '@velaros/ui/product/layout/BusinessDataTable'

import { StyleUtils } from '@utils/style/style.utils'
import { useIsDarkMode } from '@/hooks/style/useIsDarkMode'
import { useI18n } from '@/i18n'
import {
  type MemoryRecordListPillTone,
  resolveMemoryPillTintedForegroundStyle,
} from '@/utils/style/tintedSurfacePresets'

import { MemoryRecordListEmptyState } from './MemoryRecordListEmptyState'

import styles from '@/styles/components/business/memory/MemoryRecordList.module.css'

const cx = StyleUtils.bindCx(styles)

export type { MemoryRecordListPillTone }

export interface MemoryRecordListBadge {
  id: string
  label: ReactNode
  variant?: BadgeProps['variant']
  /** 记忆表格中的彩色标签，会覆盖扁平徽标填充。 */
  pillTone?: MemoryRecordListPillTone
}

export interface MemoryRecordListItem {
  id: string
  title: ReactNode
  summary: ReactNode
  /** 已裁剪的记忆来源。 */
  sourceRecord: string
  /** 元数据中已知的工作区文件夹。 */
  sourceWorkspaceFolder: Nullable<string>
  /** 文件夹行提示使用的完整工作区路径。 */
  sourceWorkspaceTitle: Nullable<string>
  /** 来源列本地化排序使用的组合键。 */
  sourceSortKey: string
  badges?: MemoryRecordListBadge[]
  footerItems?: ReactNode[]
  sortTitle: string
  sortUpdatedAt: number
  archived: boolean
}

export interface MemoryRecordListProps {
  items: MemoryRecordListItem[]
  selectedId?: LooseOptional<string>
  emptyLabel: ReactNode
  /** 空列表副文案；搜索无结果等场景可省略。 */
  emptyDescription?: ReactNode
  loading?: boolean
  loadingSlot?: ReactNode
  className?: string
  headerSlot?: ReactNode
  /** 表格正上方的工具条区（如列筛选）。 */
  tableToolbar?: ReactNode
  /** 分页旁表格页脚插槽（可选），如批量操作区。 */
  tableFooterSlot?: ReactNode
  pagination?: DataTablePaginationConfig
  scrollableBody?: boolean
  /** 表体滚动区最大高度（px 或 CSS 长度）；与 `scrollableBody` 联用实现表内滚动。 */
  bodyMaxHeight?: number | string
  /** 扁平表格：无外框/单元格边框，行垂直居中，行高略增。 */
  borderless?: boolean
  /** 合并到列表根包装器（如固定高度区域内的 flex 尺寸）。 */
  rootStyle?: CSSProperties
  rowSelection?: DataTableRowSelection<MemoryRecordListItem>
  onSelect: (id: string) => void
}

function memoryPillClass(tone: MemoryRecordListPillTone | undefined): string | undefined {
  if (!tone) return undefined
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

function MemoryRecordListBadge({
  badge,
}: {
  badge: MemoryRecordListBadge
}): ReactElement {
  const isDarkMode = useIsDarkMode()
  const foregroundStyle = useMemo(
    () =>
      badge.pillTone
        ? resolveMemoryPillTintedForegroundStyle(badge.pillTone, isDarkMode)
        : undefined,
    [badge.pillTone, isDarkMode]
  )

  return (
    <Badge
      variant={badge.variant ?? 'secondary'}
      className={StyleUtils.cn(cx('memoryTag'), memoryPillClass(badge.pillTone))}
      style={foregroundStyle}
    >
      {badge.label}
    </Badge>
  )
}

function MemoryRecordListImpl({
  items,
  selectedId,
  emptyLabel,
  emptyDescription,
  loading,
  loadingSlot,
  className,
  headerSlot,
  tableToolbar,
  tableFooterSlot,
  pagination,
  scrollableBody = false,
  bodyMaxHeight,
  borderless = false,
  rootStyle,
  rowSelection,
  onSelect,
}: MemoryRecordListProps): ReactElement {
  const { t, locale } = useI18n()

  const columns = useMemo<Array<DataTableColumn<MemoryRecordListItem>>>(() => {
    const memoryCol: DataTableColumn<MemoryRecordListItem> = {
      key: 'memory',
      title: t('memory.tableColumnMemory'),
      width: '34%',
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
    }

    const labelsCol: DataTableColumn<MemoryRecordListItem> = {
      key: 'labels',
      title: t('memory.tableColumnLabels'),
      width: '30%',
      minWidth: 120,
      render: (item) =>
        item.badges && !item.badges.isEmpty ? (
          <div className={styles.badgeWrap}>
            {item.badges.map((badge) => (
              <MemoryRecordListBadge key={badge.id} badge={badge} />
            ))}
          </div>
        ) : (
          <span className={styles.cellMuted}>—</span>
        ),
    }

    const sourceCol: DataTableColumn<MemoryRecordListItem> = {
      key: 'source',
      title: t('memory.tableColumnSource'),
      width: '22%',
      minWidth: 72,
      ellipsis: true,
      sortable: true,
      sorter: (a, b) =>
        a.sourceSortKey.localeCompare(b.sourceSortKey, locale, { sensitivity: 'base' }),
      render: (item) => {
        const rec = item.sourceRecord.trim()
        const ws = item.sourceWorkspaceFolder?.trim() ?? ''
        if (!rec && !ws) return <span className={styles.cellMuted}>—</span>
        const tooltipLines = [rec || null, item.sourceWorkspaceTitle ?? (ws || null)].filter(
          (line): line is string => !!line?.trim()
        )
        const titleAttr = optionalWhenLazy((!tooltipLines.isEmpty), () => tooltipLines.join('\n'))
        return (
          <div className={styles.cellSourceStack} title={titleAttr}>
            {rec ? (
              <span className={cx("cellSourceLine", "cellSourceLineStrong")}>
                {rec}
              </span>
            ) : null}
            {ws ? (
              <span
                className={cx("cellSourceLine", rec ? "cellSourceLineMuted" : "cellSourceLineStrong")}
                title={item.sourceWorkspaceTitle as string}
              >
                {ws}
              </span>
            ) : null}
          </div>
        )
      },
    }

    const infoCol: DataTableColumn<MemoryRecordListItem> = {
      key: 'info',
      title: t('memory.updatedAt'),
      width: '14%',
      minWidth: 68,
      align: 'left',
      sortable: true,
      defaultSortOrder: 'desc',
      sorter: (a, b) => a.sortUpdatedAt - b.sortUpdatedAt,
      render: (item) =>
        item.footerItems && !item.footerItems.isEmpty ? (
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
    }

    return [memoryCol, labelsCol, sourceCol, infoCol]
  }, [locale, t])

  const emptySlot = useMemo(
    () => <MemoryRecordListEmptyState title={emptyLabel} description={emptyDescription} />,
    [emptyDescription, emptyLabel]
  )

  return (
    <div
      data-business-memory-record-list
      className={StyleUtils.cn(cx("root", scrollableBody && "rootFill"), className)}
      style={rootStyle}
    >
      <BusinessDataTable
        columns={columns}
        data={items}
        getRowKey={(item) => item.id}
        emptySlot={emptySlot}
        emptyIcon={
          <span className={styles.listEmptyIconWrap} aria-hidden>
            <DatabaseIcon size={36} weight="duotone" />
          </span>
        }
        loading={loading}
        loadingSlot={loadingSlot}
        headerSlot={headerSlot}
        tableToolbar={tableToolbar}
        footerSlot={tableFooterSlot}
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
