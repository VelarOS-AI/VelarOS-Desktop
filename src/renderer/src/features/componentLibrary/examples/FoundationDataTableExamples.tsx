import { type ReactElement,useMemo, useState } from 'react'

import { type DataTableColumn, type DataTablePaginationConfig, Stack, Text } from '@velaros/ui-foundation'
import { BusinessDataTable } from '@velaros/ui-velar'

import { useIsChinese } from '@/features/componentLibrary/examples/foundationExampleHooks'

interface DataTableDemoRow {
  id: string
  title: string
  subtitle: string
  role: string
  updated: string
  sortTs: number
}

export function DataTableExamples(): ReactElement {
  const isZh = useIsChinese()
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(2)
  const rows = useMemo<DataTableDemoRow[]>(
    () => [
      {
        id: '1',
        title: isZh ? 'VelarOS 会话工作区' : 'VelarOS session workspace',
        subtitle: isZh ? 'Hydration 与 runtime 对齐' : 'Hydration and runtime alignment',
        role: isZh ? '知识' : 'Knowledge',
        updated: isZh ? '2026年5月6日' : 'May 6, 2026',
        sortTs: 1_717_766_400_000,
      },
      {
        id: '2',
        title: isZh ? '偏好：交付节奏' : 'Preference: delivery cadence',
        subtitle: isZh ? '多步推进、少全量检查' : 'Ship in steps, avoid full sweeps',
        role: isZh ? '用户' : 'User',
        updated: isZh ? '2026年5月5日' : 'May 5, 2026',
        sortTs: 1_717_680_000_000,
      },
      {
        id: '3',
        title: isZh ? '索引重建策略' : 'Reindex strategy',
        subtitle: isZh ? '失败批次与单条修复' : 'Batch repair vs single row',
        role: isZh ? '任务' : 'Task',
        updated: isZh ? '2026年5月4日' : 'May 4, 2026',
        sortTs: 1_717_593_600_000,
      },
    ],
    [isZh]
  )

  const pagination = useMemo((): DataTablePaginationConfig => {
    const total = rows.length
    const safePageSize = Math.max(1, pageSize)
    const pageCount = Math.max(1, Math.ceil(total / safePageSize))
    const safePage = Math.min(Math.max(1, page), pageCount)
    const from = total === 0 ? 0 : (safePage - 1) * safePageSize + 1
    const to = total === 0 ? 0 : Math.min(safePage * safePageSize, total)
    return {
      page,
      pageSize: safePageSize,
      onPageChange: setPage,
      onPageSizeChange: (next) => {
        setPageSize(next)
        setPage(1)
      },
      pageSizeOptions: [2, 5, 10],
      summaryText: isZh ? `第 ${from}–${to} 条，共 ${total} 条` : `${from}–${to} of ${total}`,
      previousPageLabel: isZh ? '上一页' : 'Previous',
      nextPageLabel: isZh ? '下一页' : 'Next',
      pageSizeLabel: isZh ? '每页条数' : 'Rows per page',
    }
  }, [isZh, page, pageSize, rows])

  const columns = useMemo<Array<DataTableColumn<DataTableDemoRow>>>(
    () => [
      {
        key: 'primary',
        title: isZh ? '记录' : 'Record',
        minWidth: 200,
        ellipsis: true,
        sortable: true,
        sorter: (a, b) => a.title.localeCompare(b.title, isZh ? 'zh-CN' : 'en-US', { sensitivity: 'base' }),
        render: (r) => (
          <Stack gap="xs" className="min-w-0">
            <Text tone="strong" className="[overflow-wrap:anywhere]">
              {r.title}
            </Text>
            <Text tone="caption" className="[overflow-wrap:anywhere]">
              {r.subtitle}
            </Text>
          </Stack>
        ),
      },
      {
        key: 'role',
        title: isZh ? '类型' : 'Kind',
        width: 96,
        render: (r) => r.role,
      },
      {
        key: 'updated',
        title: isZh ? '更新' : 'Updated',
        width: 132,
        align: 'right',
        sortable: true,
        defaultSortOrder: 'desc',
        sorter: (a, b) => a.sortTs - b.sortTs,
        render: (r) => r.updated,
      },
    ],
    [isZh]
  )

  return (
    <Stack gap="xs" className="min-w-0">
      <Text tone="caption">
        {isZh
          ? 'DataTable 提供外框与条纹；BusinessDataTable 为默认 borderless 薄封装（Memory / Skill 设置列表）。下方为后者示例。'
          : 'DataTable adds framed striped chrome; BusinessDataTable defaults to borderless for settings lists (Memory, Skill). Shown below: business list variant.'}
      </Text>
      <div className="min-w-0">
        <BusinessDataTable
          borderless
          columns={columns}
          data={rows}
          getRowKey={(r) => r.id}
          selectedRowKey="2"
          onRowClick={() => undefined}
          size="sm"
          defaultSort={{ columnKey: 'primary', order: 'asc' }}
          pagination={pagination}
        />
      </div>
    </Stack>
  )
}

export const dataTableRecommendations = [
  {
    id: 'settings-business-data-table',
    title: 'Settings lists compose BusinessDataTable',
    description:
      'Skill and memory settings screens are not a second table primitive: SkillManagementPanel and MemoryRecordList wrap BusinessDataTable (borderless chrome, optional headerSlot toolbars, sortable columns, row actions, client-side pagination). Model new settings inventories on those files instead of adding another component-library leaf.',
    code: `// Pattern: settings inventory (see SkillManagementPanel.tsx, MemoryRecordList.tsx)
<BusinessDataTable
  borderless
  columns={columns}
  data={rows}
  headerSlot={<ListToolbar />}
  pagination={tablePagination}
/>`,
  },
]
