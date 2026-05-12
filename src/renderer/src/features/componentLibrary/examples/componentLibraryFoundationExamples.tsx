import { useState, useMemo, type ReactElement } from 'react'
import {
  DatabaseIcon,
  EyeIcon,
  ListChecksIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  TrashIcon,
  WrenchIcon,
} from '@phosphor-icons/react'
import {
  CheckIcon,
  FileTextIcon,
  SettingsIcon,
  TerminalIcon,
  XIcon,
} from 'lucide-react'
import { VelarSailMark } from '@/components/brand'
import type { VelarSailMarkMotion, VelarSailMarkSize } from '@/components/brand'
import { SettingsTabsFrame } from '@/components/settings'
import { useI18n } from '@/i18n'
import {
  ActionCard,
  ActionCardIconButton,
  AppShell,
  Badge,
  BusinessDataTable,
  BusinessSurface,
  Button,
  Checkbox,
  CollapsibleBlockFrame,
  CollapsibleNav,
  CompactToolRow,
  CopyButton,
  type DataTableColumn,
  type DataTablePaginationConfig,
  DeleteOutlineIconButton,
  Disclosure,
  FileTypeIcon,
  IconButton,
  Inline,
  Input,
  Label,
  List,
  NumberInput,
  Panel,
  Picker,
  ScrollArea,
  SegmentedControl,
  Select,
  Separator,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  Stack,
  Switch,
  TabsContent,
  Textarea,
  ToolDisclosureCard,
} from '@/components/ui'
import {
  BadgePanelPlayground,
  ButtonIconPlayground,
  ChoiceControlsPlayground,
  badgePanelPlaygroundCode,
  buttonIconPlaygroundCode,
  choiceControlsPlaygroundCode,
} from '@/features/componentLibrary/playgrounds'
import type { ComponentLibraryEntry } from '@/features/componentLibrary/models/componentLibraryTypes'

function useIsChinese(): boolean {
  return useI18n().locale === 'zh-CN'
}

function MemoryEditDialogFooterPreview(): ReactElement {
  return (
    <Inline gap="sm" justify="end">
      <Button type="button" variant="outline" size="sm">
        Cancel
      </Button>
      <Button type="button" size="sm">
        Save
      </Button>
    </Inline>
  )
}

function MemoryDeleteDialogFooterPreview(): ReactElement {
  return (
    <Inline gap="sm" justify="end">
      <Button type="button" variant="outline" size="sm">
        Cancel
      </Button>
      <Button type="button" variant="destructive" size="sm">
        Delete
      </Button>
    </Inline>
  )
}

function TopBarClearActionPreview(): ReactElement {
  return (
    <Button type="button" variant="secondary" size="sm">
      <TrashIcon size={14} />
      Clear chat
    </Button>
  )
}

function MemorySearchIconButtonPreview(): ReactElement {
  return (
    <IconButton label="Search section" variant="ghost" size="icon-sm">
      <MagnifyingGlassIcon size={18} />
    </IconButton>
  )
}

function SkillCreateIconButtonPreview(): ReactElement {
  return (
    <IconButton label="Create skill" variant="ghost" size="icon-sm">
      <PlusIcon size={18} />
    </IconButton>
  )
}

function MemoryKindSelectFieldPreview(): ReactElement {
  const [kind, setKind] = useState<'note' | 'fact'>('note')

  return (
    <Stack gap="xs" style={{ maxWidth: 400 }}>
      <span style={{ fontSize: 'var(--ui-font-caption)', color: 'var(--foreground-secondary)' }}>
        Kind
      </span>
      <Select
        size="sm"
        value={kind}
        options={[
          { value: 'note', label: 'Note' },
          { value: 'fact', label: 'Fact' },
        ]}
        onChange={(value) => setKind(value as 'note' | 'fact')}
      />
    </Stack>
  )
}

function MemoryNotesTextareaPreview(): ReactElement {
  const isZh = useIsChinese()

  return (
    <Textarea
      rows={3}
      size="sm"
      aria-label={isZh ? '备注' : 'Notes'}
      defaultValue={
        isZh
          ? '与 MemoryEditDialog 相同：长说明使用独立 Textarea 字段。'
          : 'Same as MemoryEditDialog: long copy lives in a dedicated Textarea field.'
      }
    />
  )
}

function PermissionSwitchRowPreview(): ReactElement {
  const [checked, setChecked] = useState(true)

  return (
    <SettingsCard>
      <SettingsRow title="Allow outbound calls" description="PermissionToggleCard + SettingsRow pattern.">
        <Switch checked={checked} size="sm" onCheckedChange={setChecked} />
      </SettingsRow>
    </SettingsCard>
  )
}

function TeamStrategySegmentPreview(): ReactElement {
  const [strategy, setStrategy] = useState<'cost' | 'speed'>('cost')

  return (
    <SettingsCard>
      <Inline justify="between" align="center" gap="md" wrap="wrap">
        <span style={{ fontSize: 'var(--ui-font-body-sm)' }}>Team routing</span>
        <SegmentedControl
          value={strategy}
          options={[
            { value: 'cost', label: 'Cost' },
            { value: 'speed', label: 'Speed' },
          ]}
          onChange={(value) => setStrategy(value as 'cost' | 'speed')}
        />
      </Inline>
    </SettingsCard>
  )
}

function ToolCatalogCheckboxRowPreview(): ReactElement {
  const [enabled, setEnabled] = useState(true)

  return (
    <Stack gap="xs">
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <Stack gap="xs">
          <p style={{ fontWeight: 600, fontSize: 'var(--ui-font-body-sm)', margin: 0 }}>Filesystem read</p>
          <p
            style={{
              color: 'var(--foreground-secondary)',
              fontSize: 'var(--ui-font-caption)',
              margin: 0,
            }}
          >
            Same row density as ToolCatalogPanel tool rows.
          </p>
        </Stack>
        <Checkbox checked={enabled} size="sm" onCheckedChange={setEnabled} aria-label="Enable tool" />
      </div>
    </Stack>
  )
}

function MemorySaveActionCardPreview(): ReactElement {
  return (
    <ActionCard
      tone="success"
      icon={<DatabaseIcon size={17} weight="duotone" />}
      title="Memory saved"
      description="Title · summary line from chat memory card."
      actions={
        <>
          <ActionCardIconButton label="Open">
            <EyeIcon size={15} />
          </ActionCardIconButton>
          <ActionCardIconButton label="Delete">
            <TrashIcon size={15} />
          </ActionCardIconButton>
        </>
      }
    />
  )
}

function SettingsShellTabsPreview(): ReactElement {
  const [tab, setTab] = useState('system')

  return (
    <div data-library-settings-tabs-preview>
      <SettingsTabsFrame
        title="Settings"
        tabs={[
          { value: 'system', label: 'System' },
          { value: 'model', label: 'Model' },
        ]}
        value={tab}
        onValueChange={setTab}
      >
        <TabsContent value="system">
          <Panel variant="inset">System sections compose SettingsSection + SettingsCard.</Panel>
        </TabsContent>
        <TabsContent value="model">
          <Panel variant="inset">Model tab hosts provider cards with the same shell.</Panel>
        </TabsContent>
      </SettingsTabsFrame>
    </div>
  )
}

function ChoiceGeneralComposerMenuSwitchPreview(): ReactElement {
  const [plan, setPlan] = useState(true)
  const isZh = useIsChinese()

  return (
    <div
      style={{
        borderRadius: 'var(--ui-radius-control-sm)',
        border: '1px solid var(--border)',
        padding: '10px 12px',
        maxWidth: 320,
      }}
    >
      <Inline gap="sm" align="center">
        <ListChecksIcon size={14} />
        <span style={{ flex: 1, fontSize: 'var(--ui-font-body-sm)' }}>
          {isZh ? '规划模式（ChatInput 菜单行）' : 'Plan mode (ChatInput menu row)'}
        </span>
        <Switch size="sm" tone="neutral" checked={plan} onCheckedChange={setPlan} />
      </Inline>
    </div>
  )
}

function InputExtensionExamples(): ReactElement {
  const [count, setCount] = useState(3)
  const [editor, setEditor] = useState('vscode')
  const isZh = useIsChinese()

  return (
    <Stack gap="sm">
      <Inline gap="sm" wrap="wrap">
        <Label htmlFor="library-number-input">{isZh ? '步数' : 'Steps'}</Label>
        <NumberInput
          id="library-number-input"
          size="sm"
          value={count}
          min={1}
          max={10}
          onChange={setCount}
        />
        <Picker
          value={editor}
          title={isZh ? '默认编辑器' : 'Default editor'}
          icon={<FileTypeIcon fileName="app.tsx" size={14} />}
          options={[
            { value: 'vscode', label: 'Visual Studio Code' },
            { value: 'cursor', label: 'Cursor' },
            { value: 'zed', label: 'Zed' },
          ]}
          onChange={setEditor}
        />
      </Inline>
      <Inline gap="sm" wrap="wrap">
        <FileTypeIcon fileName="brief.docx" size={18} />
        <FileTypeIcon fileName="preview.png" size={18} />
        <FileTypeIcon fileName="app.tsx" size={18} />
      </Inline>
    </Stack>
  )
}

function ButtonAuxiliaryExamples(): ReactElement {
  const [deleteBordered, setDeleteBordered] = useState(false)
  const isZh = useIsChinese()

  return (
    <Stack gap="sm">
      <Inline gap="sm" align="center" wrap="wrap">
        <CopyButton
          value="bun run typecheck:web"
          label={isZh ? '复制命令' : 'Copy command'}
          copiedLabel={isZh ? '已复制' : 'Copied'}
          variant="outline"
        />
        <DeleteOutlineIconButton
          label={isZh ? '删除' : 'Delete'}
          bordered={deleteBordered}
          onClick={() => undefined}
        />
        <Switch
          size="sm"
          tone="neutral"
          checked={deleteBordered}
          onCheckedChange={setDeleteBordered}
          aria-label={isZh ? '删除按钮描边' : 'Delete button bordered'}
        />
        <span style={{ fontSize: 'var(--ui-font-caption)', color: 'var(--foreground-secondary)' }}>
          {isZh ? '切换 DeleteOutlineIconButton 的 bordered（MemoryBatchActionDock）。' : 'Toggle DeleteOutlineIconButton bordered (MemoryBatchActionDock).'}
        </span>
      </Inline>
    </Stack>
  )
}

function BadgeExamples(): ReactElement {
  const isZh = useIsChinese()

  return (
    <Inline gap="sm" wrap="wrap">
      <Badge>{isZh ? '就绪' : 'Ready'}</Badge>
      <Badge variant="secondary">{isZh ? '草稿' : 'Draft'}</Badge>
      <Badge variant="outline">{isZh ? '预览' : 'Preview'}</Badge>
      <Badge variant="destructive">{isZh ? '阻塞' : 'Blocked'}</Badge>
    </Inline>
  )
}

function PanelExamples(): ReactElement {
  const isZh = useIsChinese()

  return (
    <Stack gap="sm">
      <Panel variant="strong">
        <Stack gap="xs">
          <strong>{isZh ? '强面板' : 'Strong panel'}</strong>
          <span>{isZh ? '用于主要分组内容。' : 'Use for primary grouped content.'}</span>
        </Stack>
      </Panel>
      <Panel variant="inset">
        <Inline gap="sm" wrap="wrap">
          <CheckIcon size={15} />
          <span>
            {isZh ? '内嵌表面让次级状态保持安静。' : 'Inset surfaces keep secondary states quiet.'}
          </span>
        </Inline>
      </Panel>
    </Stack>
  )
}

function BusinessSurfaceExamples(): ReactElement {
  const isZh = useIsChinese()

  return (
    <Stack gap="sm">
      <BusinessSurface variant="default" padded>
        {isZh ? 'default：MemoryRecordDetail 区块、Skill 编辑器等只读/表单块。' : 'default: MemoryRecordDetail sections, Skill editor blocks.'}
      </BusinessSurface>
      <BusinessSurface variant="code" padded>
        <pre style={{ margin: 0, fontSize: 'var(--ui-font-caption)', whiteSpace: 'pre-wrap' }}>
          {`pnpm exec eslint src`}
        </pre>
      </BusinessSurface>
      <BusinessSurface variant="danger" padded>
        {isZh ? 'danger：强调破坏性或不一致状态。' : 'danger: destructive or inconsistent state emphasis.'}
      </BusinessSurface>
    </Stack>
  )
}

interface DataTableDemoRow {
  id: string
  title: string
  subtitle: string
  role: string
  updated: string
  sortTs: number
}

function DataTableExamples(): ReactElement {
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

  const columns = useMemo<DataTableColumn<DataTableDemoRow>[]>(
    () => [
      {
        key: 'primary',
        title: isZh ? '记录' : 'Record',
        minWidth: 200,
        ellipsis: true,
        sortable: true,
        sorter: (a, b) => a.title.localeCompare(b.title, isZh ? 'zh-CN' : 'en-US', { sensitivity: 'base' }),
        render: (r) => (
          <Stack gap="xs" style={{ minWidth: 0 }}>
            <span
              style={{
                fontSize: 'var(--ui-font-body-sm)',
                lineHeight: 'var(--ui-line-compact)',
                fontWeight: 600,
                color: 'var(--foreground)',
                overflowWrap: 'anywhere',
              }}
            >
              {r.title}
            </span>
            <span
              style={{
                fontSize: 'var(--ui-font-caption)',
                lineHeight: 'var(--ui-line-default)',
                color: 'var(--muted-foreground)',
                overflowWrap: 'anywhere',
              }}
            >
              {r.subtitle}
            </span>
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
      <span style={{ fontSize: 'var(--ui-font-caption)', color: 'var(--foreground-secondary)' }}>
        {isZh
          ? 'DataTable 提供外框与条纹；BusinessDataTable 为默认 borderless 薄封装（Memory / Skill 设置列表）。下方为后者示例。'
          : 'DataTable adds framed striped chrome; BusinessDataTable defaults to borderless for settings lists (Memory, Skill). Shown below: business list variant.'}
      </span>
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

function LayoutPrimitiveExamples(): ReactElement {
  const [shellCollapsed, setShellCollapsed] = useState(false)
  const isZh = useIsChinese()

  return (
    <Stack gap="sm">
      <Inline gap="sm" wrap="wrap">
        <Badge variant="secondary">{isZh ? '横向组合' : 'Inline group'}</Badge>
        <Button type="button" size="sm" variant="outline">
          {isZh ? '操作' : 'Action'}
        </Button>
      </Inline>
      <Separator />
      <ScrollArea axis="y" style={{ maxHeight: 88 }}>
        <List
          items={['Workspace', 'Chat', 'Debug', 'Settings']}
          keyExtractor={(item) => item}
          renderItem={(item) => (
            <Panel key={item} variant="inset">
              {item}
            </Panel>
          )}
        />
      </ScrollArea>
      <CollapsibleNav
        itemLabel={isZh ? '组件导航' : 'Component navigation'}
        selectedItemId="buttons"
        groups={[
          {
            id: 'foundation',
            title: isZh ? '基础组件' : 'Foundation',
            count: 2,
            items: [
              { id: 'buttons', label: 'Button / IconButton', description: isZh ? '命令与图标按钮' : 'Text & icon' },
              { id: 'fields', label: 'Input', description: isZh ? '表单输入' : 'Fields' },
            ],
          },
        ]}
      />
      <Separator />
      <Stack gap="xs">
        <Inline gap="sm" align="center" wrap="wrap">
          <span style={{ fontSize: 'var(--ui-font-caption)', fontWeight: 600 }}>
            AppShell
          </span>
          <Switch
            size="sm"
            tone="neutral"
            checked={shellCollapsed}
            onCheckedChange={setShellCollapsed}
            aria-label={isZh ? '侧栏收起' : 'Sidebar collapsed'}
          />
          <span style={{ fontSize: 'var(--ui-font-caption)', color: 'var(--foreground-secondary)' }}>
            {isZh ? '与 App.tsx 相同；此处用 className 压缩高度。' : 'Same contract as App.tsx; className constrains height here.'}
          </span>
        </Inline>
        <div className="min-w-0 rounded-md border border-border bg-background" style={{ height: 220 }}>
          <AppShell
            embedded
            sidebarCollapsed={shellCollapsed}
            sidebar={
              <aside
                className="absolute left-0 top-0 z-10 box-border flex h-full flex-col border-r border-border bg-muted/50 p-2 text-[11px] leading-tight text-muted-foreground"
                style={{ width: shellCollapsed ? 78 : 240 }}
              >
                {isZh ? '侧栏占位' : 'Sidebar'}
              </aside>
            }
            header={
              <div className="flex h-9 shrink-0 items-center border-b border-border px-3 text-[11px] text-muted-foreground">
                {isZh ? '顶栏占位' : 'Top bar'}
              </div>
            }
          >
            <Panel variant="inset" className="m-2 text-[11px] text-muted-foreground">
              {isZh ? '主内容：Routes / 页面' : 'Main: routes / pages'}
            </Panel>
          </AppShell>
        </div>
      </Stack>
    </Stack>
  )
}

function SettingsLayoutExamples(): ReactElement {
  const [enabled, setEnabled] = useState(true)
  const isZh = useIsChinese()

  return (
    <SettingsSection
      title={isZh ? '模型设置' : 'Model settings'}
      description={isZh ? '设置页使用统一 section、card 和 row。' : 'Settings use section, card and row.'}
    >
      <SettingsCard>
        <SettingsRow
          title={isZh ? '自动保存' : 'Auto save'}
          description={isZh ? '运行完成后保存会话状态。' : 'Persist session state after runs.'}
        >
          <Switch size="sm" tone="neutral" checked={enabled} onCheckedChange={setEnabled} />
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}

function DisclosureExamples(): ReactElement {
  const [frameOpen, setFrameOpen] = useState(true)
  const [catalogToolOn, setCatalogToolOn] = useState(true)
  const isZh = useIsChinese()

  return (
    <Stack gap="lg" className="min-w-0">
      <Stack gap="xs" className="min-w-0">
        <span style={{ fontSize: 'var(--ui-font-caption)', color: 'var(--foreground-secondary)' }}>
          {isZh
            ? 'Disclosure：ToolCatalogPanel 使用 surface="muted" 分组工具。'
            : 'Disclosure: ToolCatalogPanel uses surface="muted" for grouped tools.'}
        </span>
        <Disclosure
          surface="muted"
          defaultOpen
          showDot={false}
          title={isZh ? '文件系统' : 'Filesystem'}
          description={isZh ? '绑定工作区的工具' : 'Workspace-bound tools'}
          meta="12"
        >
          <Stack gap="xs" style={{ paddingBlock: 8 }}>
            <Inline className="min-w-0" align="center" justify="between" gap="sm">
              <span style={{ fontSize: 'var(--ui-font-body-sm)', color: 'var(--foreground)' }}>read_file</span>
              <Checkbox
                checked={catalogToolOn}
                size="sm"
                aria-label={isZh ? '启用工具' : 'Enable tool'}
                onCheckedChange={setCatalogToolOn}
              />
            </Inline>
          </Stack>
        </Disclosure>
      </Stack>

      <Stack gap="xs" className="min-w-0">
        <span style={{ fontSize: 'var(--ui-font-caption)', color: 'var(--foreground-secondary)' }}>
          {isZh
            ? 'Disclosure + CompactToolRow：轻量折叠行（成功态示例）。'
            : 'Disclosure + CompactToolRow: lightweight fold (success tone demo).'}
        </span>
        <Disclosure
          tone="success"
          title={isZh ? '计划已更新' : 'Plan updated'}
          meta="3"
          description={isZh ? '适合轻量折叠信息。' : 'Good for lightweight collapsible detail.'}
          defaultOpen
        >
          <CompactToolRow
            icon={<CheckIcon size={14} />}
            label={isZh ? '完成组件库检查' : 'Checked component library'}
            detail={isZh ? '无阻塞问题' : 'No blocking issue'}
            tone="success"
          />
        </Disclosure>
      </Stack>

      <Stack gap="xs" className="min-w-0">
        <span style={{ fontSize: 'var(--ui-font-caption)', color: 'var(--foreground-secondary)' }}>
          {isZh
            ? 'ToolDisclosureCard：对话内工具块（ToolCallBlock 默认渲染）。'
            : 'ToolDisclosureCard: chat tool blocks (ToolCallBlock default render).'}
        </span>
        <ToolDisclosureCard
          title={isZh ? '工具调用' : 'Tool call'}
          subtitle={isZh ? '参数与结果折叠展示' : 'Args and results fold away'}
          statusTone="running"
          statusIcon={<span aria-hidden style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 9999, background: 'var(--status-blue)' }} />}
          leadingIcon={<WrenchIcon size={14} />}
          meta="12s"
          defaultOpen
        >
          <CompactToolRow
            icon={<TerminalIcon size={14} />}
            label="tsc --noEmit"
            detail={isZh ? '运行中' : 'Running'}
            tone="running"
          />
        </ToolDisclosureCard>
      </Stack>

      <Stack gap="xs" className="min-w-0">
        <span style={{ fontSize: 'var(--ui-font-caption)', color: 'var(--foreground-secondary)' }}>
          {isZh
            ? 'CollapsibleBlockFrame：Widget 工具等调试块（可带 actions）。'
            : 'CollapsibleBlockFrame: debug blocks such as widget tools (optional actions).'}
        </span>
        <CollapsibleBlockFrame
          open={frameOpen}
          title={isZh ? '调试片段' : 'Debug section'}
          meta="trace"
          expandLabel={isZh ? '展开调试片段' : 'Expand debug section'}
          collapseLabel={isZh ? '折叠调试片段' : 'Collapse debug section'}
          onOpenChange={setFrameOpen}
        >
          <span style={{ fontSize: 'var(--ui-font-body-sm)', color: 'var(--muted-foreground)' }}>
            {isZh ? '适合代码、Widget 或 Debug 详情。' : 'Useful for code, widget or debug detail.'}
          </span>
        </CollapsibleBlockFrame>
      </Stack>
    </Stack>
  )
}

const disclosureRecommendations = [
  {
    id: 'tool-catalog-category',
    title: 'Tool catalog categories',
    description: 'ToolCatalogPanel stacks Disclosure with surface="muted", meta counts, and tool rows with trailing Checkbox.',
    preview: (
      <Disclosure surface="muted" defaultOpen showDot={false} title="Filesystem" description="Scoped tools" meta="8">
        <div style={{ padding: '8px 0', fontSize: 'var(--ui-font-caption)', color: 'var(--muted-foreground)' }}>
          read_file · list_dir …
        </div>
      </Disclosure>
    ),
    code: `// components/business/tool/ToolCatalogPanel.tsx
<Disclosure
  key={category.id}
  className={styles.categorySection}
  surface="muted"
  defaultOpen={false}
  description={category.description}
  meta={category.meta}
  showDot={false}
  title={category.title}
>
  {category.tools.map((tool) => (
    <div key={tool.id} className={styles.toolRow}>
      ...
      <Checkbox checked={tool.enabled} size="sm" onCheckedChange={tool.onEnabledChange} />
    </div>
  ))}
</Disclosure>`,
  },
  {
    id: 'tool-call-card',
    title: 'Chat tool disclosure',
    description:
      'ToolCallBlock renders ToolDisclosureCard with status tone/icon, wrench leading icon, args/result stacks, or CompactToolRow when compact.',
    preview: (
      <div style={{ maxWidth: 360 }}>
        <ToolDisclosureCard
          title="memory_search"
          subtitle="Query workspace knowledge"
          statusTone="success"
          statusIcon={<CheckIcon size={13} />}
          leadingIcon={<WrenchIcon size={12} />}
          defaultOpen={false}
        >
          <span style={{ fontSize: 'var(--ui-font-caption)', color: 'var(--muted-foreground)' }}>Args / result …</span>
        </ToolDisclosureCard>
      </div>
    ),
    code: `// components/debug/toolRenders/ToolCallBlock.tsx
<ToolDisclosureCard
  statusTone={tone}
  statusIcon={...}
  leadingIcon={<WrenchIcon size={12} className={styles.toolIcon} />}
  title={displayName}
  meta={...}
  subtitle={description}
  defaultOpen={false}
>
  <Stack className={styles.sections} gap="sm">...</Stack>
</ToolDisclosureCard>`,
  },
  {
    id: 'widget-debug-frame',
    title: 'Widget debug frame',
    description: 'WidgetToolRender wraps the iframe/code toggle in CollapsibleBlockFrame with expand labels and header actions.',
    preview: (
      <CollapsibleBlockFrame
        open
        title="Widget"
        meta="preview"
        expandLabel="Expand"
        collapseLabel="Collapse"
        onOpenChange={() => undefined}
      >
        <span style={{ fontSize: 'var(--ui-font-caption)' }}>WidgetFrame / SyntaxHighlighter …</span>
      </CollapsibleBlockFrame>
    ),
    code: `// components/debug/toolRenders/widget/WidgetToolRender.tsx
<CollapsibleBlockFrame
  className={styles.root}
  open={isExpanded}
  title={title}
  meta={headerMeta}
  expandLabel={t('chat.widgetExpand')}
  collapseLabel={t('chat.widgetCollapse')}
  onOpenChange={setIsExpanded}
  actions={hasRenderableWidget ? <>...</> : undefined}
>
  ...
</CollapsibleBlockFrame>`,
  },
]

const velarSailSizeOptions: { value: VelarSailMarkSize; label: string }[] = [
  { value: 'tiny', label: 'tiny' },
  { value: 'small', label: 'small' },
  { value: 'large', label: 'large' },
]

const velarSailMotionOptions: { value: VelarSailMarkMotion; label: string }[] = [
  { value: 'intro', label: 'intro' },
  { value: 'steady', label: 'steady' },
  { value: 'still', label: 'still' },
]

const velarSailPlaygroundCode = `
import { useState } from 'react'
import { VelarSailMark } from '@/components/brand'
import type { VelarSailMarkMotion, VelarSailMarkSize } from '@/components/brand'
import { Panel, SegmentedControl, SettingsCard, SettingsRow, Stack, Switch } from '@/components/ui'

export function VelarSailMarkPlayground() {
  const [size, setSize] = useState<VelarSailMarkSize>('small')
  const [motion, setMotion] = useState<VelarSailMarkMotion>('steady')
  const [animated, setAnimated] = useState(true)
  const [decorative, setDecorative] = useState(true)

  return (
    <Stack gap="md">
      <SettingsCard>
        <SettingsRow title="Size" description="tiny | small | large">
          <SegmentedControl
            value={size}
            options={[
              { value: 'tiny', label: 'tiny' },
              { value: 'small', label: 'small' },
              { value: 'large', label: 'large' },
            ]}
            onChange={(value) => setSize(value as VelarSailMarkSize)}
          />
        </SettingsRow>
        <SettingsRow title="Motion" description="Honoured when animated is true">
          <SegmentedControl
            value={motion}
            options={[
              { value: 'intro', label: 'intro' },
              { value: 'steady', label: 'steady' },
              { value: 'still', label: 'still' },
            ]}
            onChange={(value) => setMotion(value as VelarSailMarkMotion)}
          />
        </SettingsRow>
        <SettingsRow title="Animated" description="false forces still motion">
          <Switch size="sm" tone="neutral" checked={animated} onCheckedChange={setAnimated} />
        </SettingsRow>
        <SettingsRow title="Decorative" description="false exposes role=img + aria-label">
          <Switch size="sm" tone="neutral" checked={decorative} onCheckedChange={setDecorative} />
        </SettingsRow>
      </SettingsCard>
      <Panel variant="inset">
        <VelarSailMark size={size} motion={motion} animated={animated} decorative={decorative} />
      </Panel>
    </Stack>
  )
}
`

function VelarSailMarkPlayground(): ReactElement {
  const [size, setSize] = useState<VelarSailMarkSize>('small')
  const [motion, setMotion] = useState<VelarSailMarkMotion>('steady')
  const [animated, setAnimated] = useState(true)
  const [decorative, setDecorative] = useState(true)
  const isZh = useIsChinese()

  return (
    <Stack gap="md">
      <SettingsCard>
        <SettingsRow
          title={isZh ? '尺寸' : 'Size'}
          description={
            isZh
              ? 'tiny：侧栏收起；small：空状态；large：开屏与大型留白。'
              : 'tiny: collapsed rail; small: empty states; large: splash surfaces.'
          }
        >
          <SegmentedControl
            value={size}
            options={velarSailSizeOptions}
            onChange={(value) => setSize(value as VelarSailMarkSize)}
          />
        </SettingsRow>
        <SettingsRow
          title={isZh ? '动画形态' : 'Motion'}
          description={
            isZh
              ? '仅在 animated 为 true 时生效；关闭动画后内部固定为 still。'
              : 'Applied when animated is true; turning animation off pins still frames.'
          }
        >
          <SegmentedControl
            value={motion}
            options={velarSailMotionOptions}
            onChange={(value) => setMotion(value as VelarSailMarkMotion)}
          />
        </SettingsRow>
        <SettingsRow
          title={isZh ? '启用动画' : 'Animated'}
          description={isZh ? '对应 VelarSailMark 的 animated prop。' : 'Maps to the animated prop.'}
        >
          <Switch size="sm" tone="neutral" checked={animated} onCheckedChange={setAnimated} />
        </SettingsRow>
        <SettingsRow
          title={isZh ? '仅装饰（隐藏读屏）' : 'Decorative'}
          description={
            isZh
              ? '关闭后以 role="img" 与 aria-label 暴露给辅助技术。'
              : 'When false, exposes role="img" and aria-label for assistive tech.'
          }
        >
          <Switch size="sm" tone="neutral" checked={decorative} onCheckedChange={setDecorative} />
        </SettingsRow>
      </SettingsCard>
      <Panel variant="inset">
        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            minHeight: 128,
            paddingBlock: 16,
          }}
        >
          <VelarSailMark size={size} motion={motion} animated={animated} decorative={decorative} />
        </div>
      </Panel>
    </Stack>
  )
}

const velarSailRecommendations = [
  {
    id: 'startup-intro',
    title: 'Startup splash (intro)',
    description:
      'StartupIntro in RootRuntime.tsx places the mark inside appStartupSailScene with no props—defaults are large size and intro motion while the startup shell runs.',
    preview: (
      <div style={{ display: 'flex', justifyContent: 'center', padding: 12 }}>
        <VelarSailMark size="large" motion="intro" animated decorative />
      </div>
    ),
    code: `// RootRuntime.tsx — StartupIntro
<div className={className} aria-busy={!isReady}>
  <div className="appStartupSailScene">
    <VelarSailMark />
  </div>
  {/* progress + wordmark follow */}
</div>`,
  },
  {
    id: 'sidebar-tiny',
    title: 'Collapsed sidebar mark',
    description: 'SidebarHeader shows a tiny steady mark inside the ghost brand Button when the rail is collapsed.',
    preview: (
      <div style={{ display: 'flex', justifyContent: 'center', padding: 12 }}>
        <VelarSailMark size="tiny" motion="steady" animated decorative />
      </div>
    ),
    code: `// components/shell/sidebar/SidebarHeader.tsx
<Button type="button" variant="ghost" size={collapsed ? 'icon-sm' : 'sm'} className={cx('brandButton', collapsed && 'collapsed')} ...>
  {collapsed ? (
    <VelarSailMark className={styles.collapsedBrandMark} motion="steady" size="tiny" />
  ) : (
    <p className={styles.brandTitle}>VelarOS</p>
  )}
</Button>`,
  },
  {
    id: 'empty-state-small',
    title: 'Chat empty state',
    description:
      'EmptyState stacks a small steady mark at the top of a centered Stack, above WorkspaceSessionControl.',
    preview: (
      <div style={{ display: 'flex', justifyContent: 'center', padding: 12 }}>
        <VelarSailMark motion="steady" size="small" animated decorative />
      </div>
    ),
    code: `// components/chat/panes/EmptyState.tsx
<Stack className={styles.root} align="center" gap="lg">
  <VelarSailMark className={styles.brandMark} motion="steady" size="small" />
  <WorkspaceSessionControl
    sessionId={sessionId}
    refreshKey={refreshKey}
    mode={workspaceControl?.mode ?? 'add-only'}
    readOnly={workspaceControl?.readOnly}
    showAddButton={workspaceControl?.showAddButton}
    variant={workspaceControl?.variant}
  />
</Stack>`,
  },
]

const buttonRecommendations = [
  {
    id: 'primary-command',
    title: 'Settings dialog footer (save flow)',
    description:
      'Same pairing as MemoryEditDialog: outline cancel plus primary save, both size="sm", inside SettingsPanelDialog footer.',
    preview: <MemoryEditDialogFooterPreview />,
    code: `// components/settings/memory/MemoryEditDialog.tsx
<Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
  {t('common.cancel')}
</Button>
<Button type="button" size="sm" disabled={submitting} onClick={onSave}>
  {t(dialogActionKey)}
</Button>`,
  },
  {
    id: 'secondary-command',
    title: 'Destructive confirmation footer',
    description:
      'Same as MemoryDeleteDialog: outline dismiss plus destructive confirm with compact sm controls.',
    preview: <MemoryDeleteDialogFooterPreview />,
    code: `// components/settings/memory/MemoryDeleteDialog.tsx
<Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
  {t('common.cancel')}
</Button>
<Button type="button" variant="destructive" size="sm" onClick={onConfirm}>
  {t('memory.deleteConfirmAction')}
</Button>`,
  },
  {
    id: 'destructive-command',
    title: 'Top bar secondary action',
    description:
      'Same as TopBar clear affordance: secondary variant, sm size, leading Phosphor icon with short verb.',
    preview: <TopBarClearActionPreview />,
    code: `// components/shell/TopBar.tsx
<Button type="button" variant="secondary" size="sm" onClick={() => setClearDialogOpen(true)}>
  <TrashIcon size={14} />
  {t('topBar.clear')}
</Button>`,
  },
]

const iconButtonRecommendations = [
  {
    id: 'toolbar-icon',
    title: 'Anchored search control (memory settings)',
    description:
      'Same wiring as MemorySettingsPanel section search: ghost + icon-sm inside AnchoredPopover anchor slot.',
    preview: <MemorySearchIconButtonPreview />,
    code: `// components/settings/memory/MemorySettingsPanel.tsx
<IconButton
  {...anchorProps}
  label={t('memory.sectionSearchAriaLabel')}
  variant="ghost"
  size="icon-sm"
  className={styles.searchIconBtn}
>
  <MagnifyingGlassIcon size={18} />
</IconButton>`,
  },
  {
    id: 'visible-boundary',
    title: 'Section title addon (skills)',
    description:
      'Same as SkillSettingsPanel title row: ghost icon-sm for create next to the section search popover.',
    preview: <SkillCreateIconButtonPreview />,
    code: `// components/settings/sections/SkillSettingsPanel.tsx
<IconButton
  label={t('settings.skillCreate')}
  variant="ghost"
  size="icon-sm"
  className={styles.searchIconBtn}
  onClick={onCreate}
>
  <PlusIcon size={18} />
</IconButton>`,
  },
]

const fieldRecommendations = [
  {
    id: 'compact-filter',
    title: 'Popover filter field',
    description:
      'Same as MemorySettingsPanel / SkillSettingsPanel search popovers: Input size="sm" with localized placeholder.',
    preview: (
      <Input size="sm" placeholder="Search memory…" aria-label="Search memory" defaultValue="" />
    ),
    code: `// components/settings/memory/MemorySettingsPanel.tsx
<Input
  size="sm"
  className={styles.searchInput}
  value={query}
  placeholder={t('memory.searchPlaceholder')}
  onChange={(event) => onQueryChange(event.target.value)}
  aria-label={t('memory.searchPlaceholder')}
/>`,
  },
  {
    id: 'select-with-description',
    title: 'Form grid select',
    description:
      'Same as MemoryEditDialog: Select size="sm" bound to draft state with localized option labels.',
    preview: <MemoryKindSelectFieldPreview />,
    code: `// components/settings/memory/MemoryEditDialog.tsx
<Select
  size="sm"
  value={draft.kind}
  options={draftKindOptions}
  onChange={(value) => onDraftChange({ kind: value })}
/>`,
  },
  {
    id: 'textarea-notes',
    title: 'Long-form field',
    description: 'Same as MemoryEditDialog body: Textarea size="sm" for multi-line user content.',
    preview: <MemoryNotesTextareaPreview />,
    code: `// components/settings/memory/MemoryEditDialog.tsx
<Textarea
  rows={4}
  value={draft.summary}
  onChange={(event) => onDraftChange({ summary: event.target.value })}
/>`,
  },
  {
    id: 'settings-memory-and-model-forms',
    title: 'Settings memory, model and system form wiring',
    description:
      'MemoryOverviewPanel, ModelSelectionControl, ModelProviderConfigCard, ModelSettingsStatusBlock, DefaultEditorSelectRow, and SystemPromptAppendField stack the same Input / Select / Textarea / SettingsRow primitives documented in this section—use them as reference implementations for dense settings instead of separate catalog leaves.',
    code: `// Reference implementations
// components/business/memory/MemoryOverviewPanel.tsx
// components/business/model/ModelSelectionControl.tsx
// components/business/model/ModelProviderConfigCard.tsx
// components/business/model/ModelSettingsStatusBlock.tsx
// components/business/system/DefaultEditorSelectRow.tsx
// components/business/system/SystemPromptAppendField.tsx`,
  },
]

const choiceRecommendations = [
  {
    id: 'quiet-switch',
    title: 'Permission row switch',
    description:
      'Same as PermissionToggleCard: SettingsRow + Switch size="sm" without tone override for grouped settings.',
    preview: <PermissionSwitchRowPreview />,
    code: `// components/business/system/PermissionToggleCard.tsx
<SettingsRow title={item.title} description={item.description}>
  <Switch checked={item.checked} disabled={item.disabled} size="sm" onCheckedChange={item.onChange} />
</SettingsRow>`,
  },
  {
    id: 'segmented-local-mode',
    title: 'Strategy picker in settings card',
    description:
      'Same as TeamModelMatrixCard: SegmentedControl in the card header next to dense typography, not app navigation.',
    preview: <TeamStrategySegmentPreview />,
    code: `// components/business/model/TeamModelMatrixCard.tsx
<SegmentedControl
  value={strategy}
  options={strategyOptions}
  onChange={onStrategyChange}
/>`,
  },
  {
    id: 'tool-catalog-checkbox',
    title: 'Tool row checkbox',
    description:
      'Same as ToolCatalogPanel: Checkbox size="sm" at the end of a dense tool row with stacked copy.',
    preview: <ToolCatalogCheckboxRowPreview />,
    code: `// components/business/tool/ToolCatalogPanel.tsx
<Checkbox
  className={styles.toolCheckbox}
  checked={tool.enabled}
  size="sm"
  disabled={tool.disabled}
  onCheckedChange={tool.onEnabledChange}
/>`,
  },
]

const feedbackRecommendations = [
  {
    id: 'action-card',
    title: 'Chat memory save card',
    description:
      'Same as MemorySaveCard: success tone, DatabaseIcon, compact title/description, icon-only actions with Phosphor icons.',
    preview: <MemorySaveActionCardPreview />,
    code: `// components/chat/conversation/tools/MemorySaveCard.tsx
<ActionCard
  tone="success"
  icon={<DatabaseIcon size={17} weight="duotone" />}
  title={t('chat.memoryCardTitle')}
  description={detail}
  actions={...}
/>`,
  },
]

const dataTableRecommendations = [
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

const layoutRecommendations = [
  {
    id: 'project-discovery-roots-list',
    title: 'Editable scan roots list',
    description:
      'ProjectDiscoveryRootsPanel stacks dense rows with inline actions inside a settings card—compose from Stack, Inline, Button and border tokens instead of treating it as a separate catalog primitive.',
    code: `// components/business/system/ProjectDiscoveryRootsPanel.tsx
<Stack gap="sm">...</Stack>`,
  },
]

const businessSurfaceRecommendations = [
  {
    id: 'memory-record-detail-pane',
    title: 'Memory inspect sections',
    description:
      'MemoryRecordDetail composes BusinessSurface variants for summary vs code-style blocks plus tag chips—prefer this over bespoke bordered panels inside settings dialogs.',
    code: `// components/business/memory/MemoryRecordDetail.tsx
<BusinessSurface variant="default" padded>...</BusinessSurface>
<BusinessSurface variant="code" padded>...</BusinessSurface>`,
  },
]

const tabsRecommendations = [
  {
    id: 'local-tabs',
    title: 'Settings page shell',
    description:
      'Same as SettingsPage: ScrollArea + Stack + Tabs with title row and TabsList; each surface is a TabsContent. Prefer SettingsTabsFrame so the shell is not duplicated.',
    preview: <SettingsShellTabsPreview />,
    code: `// pages/SettingsPage.tsx — shell from components/settings/layout/SettingsTabsFrame.tsx
import { SettingsTabsFrame } from '@/components/settings'
import { TabsContent } from '@/components/ui'

<SettingsTabsFrame title={t('settings.title')} tabs={tabs} value={activeTab} onValueChange={setActiveTab}>
  <TabsContent value="system">
    <SystemSettingsSection />
  </TabsContent>
</SettingsTabsFrame>`,
  },
]

const buttonAndIconRecommendations = [...buttonRecommendations, ...iconButtonRecommendations]

export const foundationComponentEntries: ComponentLibraryEntry[] = [
  {
    id: 'buttons',
    name: 'Button / IconButton',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: 'components/ui',
    usage:
      'Button: text or icon+text actions in settings dialogs (MemoryEditDialog / MemoryDeleteDialog), destructive confirms, and TopBar secondary actions. IconButton: icon-only anchors in Memory / Skills section search popovers and SettingsSection titleAddon rows (ghost + icon-sm with panel module classes). CopyButton + DeleteOutlineIconButton: clipboard and destructive icon affordances (MemoryBatchActionDock).',
    avoid:
      'Do not use Button for icon-only targets; do not put visible copy inside IconButton. Keep dialog footers on size="sm" to match Velar settings density.',
    recommendations: buttonAndIconRecommendations,
    api: [
      {
        name: 'Button.variant',
        description: 'Visual emphasis for text or icon+text commands.',
        type: "'default' | 'outline' | 'secondary' | 'ghost' | 'destructive' | 'link'",
        defaultValue: "'default'",
        recommended: "'default' for primary, 'outline' for secondary",
      },
      {
        name: 'Button.size',
        description: 'Control height and density.',
        type: "'default' | 'sm' | 'lg' | 'icon' | 'icon-sm' | 'icon-lg'",
        defaultValue: "'default'",
        recommended: "'sm' in compact app surfaces",
      },
      {
        name: 'Button.type',
        description: 'HTML button type. Always set it in forms and toolbars.',
        type: "'button' | 'submit' | 'reset'",
        recommended: "'button'",
      },
      {
        name: 'IconButton.label',
        description: 'Accessible label mapped to aria-label and the default title.',
        type: 'string',
        recommended: 'Required',
      },
      {
        name: 'IconButton.size',
        description: 'Icon-only density preset.',
        type: "'icon' | 'icon-sm' | 'icon-lg'",
        defaultValue: "'icon'",
        recommended: "'icon-sm' in toolbars",
      },
      {
        name: 'IconButton.variant',
        description: 'Icon button visual treatment.',
        type: "ButtonProps['variant']",
        defaultValue: "'ghost'",
        recommended: "'ghost' by default, 'outline' when isolated",
      },
    ],
    examples: [
      { id: 'button-auxiliary', label: 'Copy + delete outline', node: <ButtonAuxiliaryExamples /> },
      {
        id: 'buttons-playground',
        label: 'Button / IconButton props',
        node: <ButtonIconPlayground />,
        code: buttonIconPlaygroundCode,
        interactive: true,
      },
    ],
  },
  {
    id: 'fields',
    name: 'Input / Select / Textarea / NumberInput / Picker',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: 'components/ui',
    usage:
      'Dense settings forms: MemoryEditDialog uses Select + Textarea with size="sm"; Memory/Skill panels use Input inside AnchoredPopover search surfaces. Model, system and memory overview rows reuse the same primitives—see Recommended usage for source index.',
    avoid: 'Keep IPC DTOs out of raw inputs; map to view models in hooks/settings before rendering.',
    recommendations: fieldRecommendations,
    examples: [{ id: 'input-extensions', label: 'Numeric / picker helpers', node: <InputExtensionExamples /> }],
  },
  {
    id: 'choice-controls',
    name: 'Switch / Checkbox / SegmentedControl',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: 'components/ui',
    usage:
      'Switch rows mirror PermissionToggleCard; SegmentedControl mirrors TeamModelMatrixCard strategy headers; Checkbox mirrors ToolCatalogPanel tool rows. Those product components are reference compositions—follow this section instead of duplicating them as catalog leaves.',
    avoid: 'Do not replace SegmentedControl with Tabs for app-level navigation; reserve Tabs for shells such as SettingsPage.',
    recommendations: choiceRecommendations,
    examples: [
      {
        id: 'choice-controls-playground',
        label: 'Switch / Checkbox / SegmentedControl props',
        node: <ChoiceControlsPlayground />,
        code: choiceControlsPlaygroundCode,
        interactive: true,
      },
      {
        id: 'composer-neutral-switch',
        label: 'Neutral switch inside composer menu',
        node: <ChoiceGeneralComposerMenuSwitchPreview />,
      },
    ],
  },
  {
    id: 'feedback',
    name: 'Badge / Panel / ActionCard / Settings',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: 'components/ui',
    usage:
      'ActionCard follows MemorySaveCard in chat; Badge/Panel/Settings primitives compose settings sections such as ModelSettingsSection cards.',
    avoid:
      'Keep ActionCard copy to a single detail line; push tables or long prose into SettingsCard / Panel instead.',
    recommendations: feedbackRecommendations,
    api: [
      {
        name: 'ActionCard.title',
        description: 'Primary one-line label shown beside the leading icon.',
        type: 'ReactNode',
      },
      {
        name: 'ActionCard.description',
        description: 'Single compact detail line; pass already-formatted workspace paths.',
        type: 'ReactNode',
      },
      {
        name: 'ActionCard.actions',
        description: 'Right-side action slot, usually composed with ActionCardIconButton.',
        type: 'ReactNode',
      },
      {
        name: 'ActionCardIconButton.label',
        description: 'Accessible action label used for tooltip/title and aria-label.',
        type: 'string',
      },
    ],
    examples: [
      {
        id: 'feedback-playground',
        label: 'Badge / Panel props',
        node: <BadgePanelPlayground />,
        code: badgePanelPlaygroundCode,
        interactive: true,
      },
      { id: 'badges', label: 'Badges', node: <BadgeExamples /> },
      { id: 'panels', label: 'Panels', node: <PanelExamples /> },
      { id: 'settings-layout', label: 'Settings layout', node: <SettingsLayoutExamples /> },
    ],
  },
  {
    id: 'velar-sail-mark',
    name: 'VelarSailMark',
    layer: 'UI',
    status: 'ready',
    domain: 'Brand',
    source: 'components/brand',
    usage:
      'Product sail mark: StartupIntro in RootRuntime wraps default props inside appStartupSailScene; SidebarHeader uses tiny+steady inside the ghost brand Button when collapsed; EmptyState stacks small+steady above WorkspaceSessionControl.',
    avoid:
      'Do not stack multiple marks in one dense toolbar row; reserve tiny for rail chrome and large for hero moments only.',
    recommendations: velarSailRecommendations,
    api: [
      {
        name: 'size',
        description: 'Layout preset controlling artboard bounds and stroke scale.',
        type: "'tiny' | 'small' | 'large'",
        defaultValue: "'large'",
        recommended: "'tiny' in collapsed chrome, 'small' in empty states",
      },
      {
        name: 'motion',
        description: 'Animation personality when animated is true.',
        type: "'intro' | 'steady' | 'still'",
        defaultValue: "'intro'",
        recommended: "'steady' for recurring UI chrome",
      },
      {
        name: 'animated',
        description: 'Toggles CSS/SVG motion; false pins the mark to the still frame.',
        type: 'boolean',
        defaultValue: 'true',
      },
      {
        name: 'decorative',
        description: 'When true, hides the mark from assistive tech via aria-hidden.',
        type: 'boolean',
        defaultValue: 'true',
        recommended: 'false only when the mark is the primary communicated brand',
      },
    ],
    examples: [
      {
        id: 'velar-sail-mark-playground',
        label: 'Configurable preview',
        node: <VelarSailMarkPlayground />,
        code: velarSailPlaygroundCode,
        interactive: true,
      },
    ],
  },
  {
    id: 'data-table',
    name: 'DataTable / BusinessDataTable',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: 'components/ui/layout/DataTable.tsx, BusinessDataTable.tsx',
    usage:
      'DataTable: framed striped grid and pagination for generic dense lists. BusinessDataTable defaults to borderless for settings-style inventories; skill and memory settings extend that primitive—see Recommended usage.',
    avoid:
      'Avoid for free-form chat transcripts; use List or custom cards. Radix has no table primitive—keep semantics on native <table>.',
    recommendations: dataTableRecommendations,
    examples: [{ id: 'data-table', label: 'Table + pagination', node: <DataTableExamples /> }],
  },
  {
    id: 'business-surfaces',
    name: 'BusinessSurface',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: 'components/ui/layout/BusinessSurface.tsx',
    usage:
      'Borderless tonal blocks for dialog bodies and inspect panels: MemoryRecordDetail sections, SkillEditorDialog editors. Prefer over ad-hoc bordered boxes inside SettingsPanelDialog.',
    avoid: 'Do not replace Panel chrome in generic layouts; reserve BusinessSurface for Velar business/read-only blocks.',
    recommendations: businessSurfaceRecommendations,
    examples: [{ id: 'business-surface-variants', label: 'Variants', node: <BusinessSurfaceExamples /> }],
  },
  {
    id: 'layout-primitives',
    name: 'Stack / Inline / List / ScrollArea / CollapsibleNav / AppShell',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: 'components/ui',
    usage:
      'Use layout primitives to compose dense surfaces before adding feature-specific CSS. AppShell matches App.tsx (sidebar offset + main + header + scrollable content). In docs or stories use `embedded` plus a bounded-height wrapper so the shell does not use `100vh` and break the page layout.',
    avoid:
      'Avoid one-off spacing wrappers when Stack, Inline, List or ScrollArea already express the structure.',
    recommendations: layoutRecommendations,
    examples: [{ id: 'layout-primitives', label: 'Layout primitives', node: <LayoutPrimitiveExamples /> }],
  },
  {
    id: 'disclosure-surfaces',
    name: 'Disclosure / ToolDisclosureCard / CollapsibleBlockFrame / CompactToolRow',
    layer: 'UI',
    status: 'ready',
    domain: 'Debug / Tool output',
    source:
      'components/ui/layout/Disclosure.tsx, ToolDisclosureCard.tsx, CollapsibleBlockFrame.tsx, CompactToolRow.tsx',
    usage:
      'Disclosure: grouped settings or catalog sections (ToolCatalogPanel). ToolDisclosureCard: chat tool headers with expandable detail (ToolCallBlock). CollapsibleBlockFrame: widget / code-heavy tool bodies with optional header actions (WidgetToolRender). CompactToolRow: single-line tool summary rows inside cards or compact lists.',
    avoid:
      'Do not hand-roll `<details>` chrome in debug renderers when these primitives exist; avoid duplicating status dots outside ToolDisclosureCard.',
    recommendations: disclosureRecommendations,
    examples: [{ id: 'disclosure-surfaces', label: 'Disclosure surfaces', node: <DisclosureExamples /> }],
  },
  {
    id: 'tabs',
    name: 'Tabs',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: 'components/ui/layout/Tabs',
    usage:
      'Velar uses Radix Tabs for the settings shell (see SettingsPage + SettingsTabsFrame): title row, TabsList triggers, and TabsContent per domain section.',
    avoid: 'Do not reuse this shell for chat-level navigation; keep chat navigation in shell/top bar patterns.',
    recommendations: tabsRecommendations,
    examples: [],
  },
]
