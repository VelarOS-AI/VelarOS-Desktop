import { useState, type ReactElement } from 'react'
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  FileTextIcon,
  MoreHorizontalIcon,
  PlayIcon,
  RefreshCwIcon,
  SearchIcon,
  SettingsIcon,
  TerminalIcon,
  XIcon,
} from 'lucide-react'
import { useI18n } from '@/i18n'
import {
  ActionCard,
  ActionCardIconButton,
  Badge,
  Button,
  Checkbox,
  CollapsibleBlockFrame,
  CollapsibleNav,
  CompactToolRow,
  CopyButton,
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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  ToolDisclosureCard,
} from '@/components/ui'
import type { ComponentLibraryEntry } from '@/features/componentLibrary/models/componentLibraryTypes'

function useIsChinese(): boolean {
  return useI18n().locale === 'zh-CN'
}

function ButtonExamples(): ReactElement {
  const isZh = useIsChinese()

  return (
    <Stack gap="sm">
      <Inline gap="sm" wrap="wrap">
        <Button type="button">
          <PlayIcon size={15} />
          {isZh ? '运行' : 'Run'}
        </Button>
        <Button type="button" variant="outline">
          <DownloadIcon size={15} />
          {isZh ? '导出' : 'Export'}
        </Button>
        <Button type="button" variant="secondary">
          <RefreshCwIcon size={15} />
          {isZh ? '刷新' : 'Refresh'}
        </Button>
        <Button type="button" variant="ghost">
          <SettingsIcon size={15} />
          {isZh ? '配置' : 'Configure'}
        </Button>
      </Inline>
      <Inline gap="sm" wrap="wrap">
        <Button type="button" size="sm" variant="outline">
          {isZh ? '小尺寸' : 'Small'}
        </Button>
        <Button type="button" size="lg">
          {isZh ? '大操作' : 'Large action'}
        </Button>
        <Button type="button" variant="destructive">
          {isZh ? '移除' : 'Remove'}
        </Button>
        <Button type="button" disabled>
          {isZh ? '不可用' : 'Disabled'}
        </Button>
      </Inline>
    </Stack>
  )
}

function IconButtonExamples(): ReactElement {
  const isZh = useIsChinese()

  return (
    <Inline gap="sm" wrap="wrap">
      <IconButton label={isZh ? '复制' : 'Copy'} variant="outline">
        <CopyIcon size={15} />
      </IconButton>
      <IconButton label={isZh ? '搜索' : 'Search'} size="icon-sm">
        <SearchIcon size={14} />
      </IconButton>
      <IconButton label={isZh ? '更多操作' : 'More actions'}>
        <MoreHorizontalIcon size={15} />
      </IconButton>
      <IconButton label={isZh ? '不可用操作' : 'Disabled action'} disabled>
        <RefreshCwIcon size={15} />
      </IconButton>
    </Inline>
  )
}

function FieldExamples(): ReactElement {
  const [mode, setMode] = useState('balanced')
  const isZh = useIsChinese()

  return (
    <Stack gap="sm">
      <Inline gap="sm" wrap="wrap">
        <Input defaultValue="VelarOS Desktop" aria-label={isZh ? '名称' : 'Name'} />
        <Input
          placeholder={isZh ? '搜索组件' : 'Search components'}
          size="sm"
          aria-label={isZh ? '搜索组件' : 'Search components'}
        />
      </Inline>
      <Select
        value={mode}
        size="sm"
        options={[
          {
            value: 'compact',
            label: isZh ? '紧凑' : 'Compact',
            description: isZh ? '高密度工作界面' : 'Dense work surfaces',
          },
          {
            value: 'balanced',
            label: isZh ? '均衡' : 'Balanced',
            description: isZh ? '默认桌面界面' : 'Default desktop surfaces',
          },
          {
            value: 'quiet',
            label: isZh ? '低强调' : 'Quiet',
            description: isZh ? '低强调控件' : 'Low emphasis controls',
          },
        ]}
        onChange={setMode}
      />
      <Textarea
        defaultValue={
          isZh
            ? '重复操作界面使用紧凑文案。长文本应放在面板里，而不是控件里。'
            : 'Use compact copy for repeated operational surfaces. Keep long text in panels, not controls.'
        }
        aria-label={isZh ? '备注' : 'Notes'}
        rows={3}
      />
    </Stack>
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
        <CopyButton
          value="bun run typecheck:web"
          label={isZh ? '复制命令' : 'Copy command'}
          copiedLabel={isZh ? '已复制' : 'Copied'}
          variant="outline"
        />
        <FileTypeIcon fileName="brief.docx" size={18} />
        <FileTypeIcon fileName="preview.png" size={18} />
        <FileTypeIcon fileName="app.tsx" size={18} />
      </Inline>
    </Stack>
  )
}

function ChoiceExamples(): ReactElement {
  const [enabled, setEnabled] = useState(true)
  const [checked, setChecked] = useState(true)
  const [density, setDensity] = useState<'regular' | 'compact'>('regular')
  const isZh = useIsChinese()

  return (
    <Stack gap="sm">
      <Inline gap="sm" wrap="wrap">
        <Switch checked={enabled} onCheckedChange={setEnabled} />
        <Switch checked={false} disabled />
        <Checkbox
          checked={checked}
          onCheckedChange={setChecked}
          aria-label={isZh ? '包含改动' : 'Include changes'}
        />
        <Checkbox checked={false} disabled aria-label={isZh ? '不可用选项' : 'Disabled option'} />
      </Inline>
      <SegmentedControl
        value={density}
        options={[
          { value: 'regular', label: isZh ? '常规' : 'Regular' },
          { value: 'compact', label: isZh ? '紧凑' : 'Compact' },
        ]}
        onChange={setDensity}
      />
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

function LayoutPrimitiveExamples(): ReactElement {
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
        selectedItemId="button"
        groups={[
          {
            id: 'foundation',
            title: isZh ? '基础组件' : 'Foundation',
            count: 2,
            items: [
              { id: 'button', label: 'Button', description: isZh ? '命令按钮' : 'Commands' },
              { id: 'fields', label: 'Input', description: isZh ? '表单输入' : 'Fields' },
            ],
          },
        ]}
      />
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

function ActionCardExamples(): ReactElement {
  const isZh = useIsChinese()

  return (
    <ActionCard
      tone="info"
      icon={<CheckIcon size={15} />}
      title={isZh ? '切换工作区？' : 'Switch workspace?'}
      description={
        isZh
          ? '后续工具将默认使用该项目。session/VelarOS-Desktop'
          : 'Future tools will use this project by default. session/VelarOS-Desktop'
      }
      actions={
        <>
          <ActionCardIconButton label={isZh ? '切换' : 'Switch'}>
            <CheckIcon size={14} />
          </ActionCardIconButton>
          <ActionCardIconButton label={isZh ? '查看' : 'View'}>
            <SearchIcon size={14} />
          </ActionCardIconButton>
          <ActionCardIconButton label={isZh ? '忽略' : 'Ignore'}>
            <XIcon size={14} />
          </ActionCardIconButton>
        </>
      }
    />
  )
}

function DisclosureExamples(): ReactElement {
  const [frameOpen, setFrameOpen] = useState(true)
  const isZh = useIsChinese()

  return (
    <Stack gap="sm">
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
      <ToolDisclosureCard
        title={isZh ? '命令执行' : 'Command run'}
        subtitle="bun run typecheck:web"
        statusTone="running"
        leadingIcon={<TerminalIcon size={14} />}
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
      <CollapsibleBlockFrame
        open={frameOpen}
        title={isZh ? '调试片段' : 'Debug section'}
        meta="trace"
        expandLabel={isZh ? '展开调试片段' : 'Expand debug section'}
        collapseLabel={isZh ? '折叠调试片段' : 'Collapse debug section'}
        onOpenChange={setFrameOpen}
      >
        <span>{isZh ? '适合代码、Widget 或 Debug 详情。' : 'Useful for code, widget or debug detail.'}</span>
      </CollapsibleBlockFrame>
    </Stack>
  )
}

function TabsExamples(): ReactElement {
  const isZh = useIsChinese()

  return (
    <Tabs defaultValue="preview">
      <TabsList>
        <TabsTrigger value="preview">{isZh ? '预览' : 'Preview'}</TabsTrigger>
        <TabsTrigger value="states">{isZh ? '状态' : 'States'}</TabsTrigger>
        <TabsTrigger value="notes">{isZh ? '备注' : 'Notes'}</TabsTrigger>
      </TabsList>
      <TabsContent value="preview">{isZh ? '默认内容界面' : 'Default content surface'}</TabsContent>
      <TabsContent value="states">
        {isZh ? '加载、空状态、错误、不可用' : 'Loading, empty, error, disabled'}
      </TabsContent>
      <TabsContent value="notes">
        {isZh ? '紧凑面板中保持标签简短' : 'Keep labels short in compact panels'}
      </TabsContent>
    </Tabs>
  )
}

const buttonRecommendations = [
  {
    id: 'primary-command',
    title: 'Primary command in compact surfaces',
    description:
      'Prefer a small Button with an icon and short verb. Use the default variant for the main command in a local toolbar or footer.',
    code: `
<Button type="button" size="sm">
  <PlayIcon size={14} />
  运行
</Button>
`,
  },
  {
    id: 'secondary-command',
    title: 'Secondary command',
    description:
      'Use outline for secondary actions that still need a visible target. Keep ghost for low-emphasis inline actions only.',
    code: `
<Button type="button" size="sm" variant="outline">
  <DownloadIcon size={14} />
  导出
</Button>
`,
  },
  {
    id: 'destructive-command',
    title: 'Destructive command',
    description:
      'Use destructive only for irreversible or clearly risky actions; keep the label explicit.',
    code: `
<Button type="button" size="sm" variant="destructive">
  删除
</Button>
`,
  },
]

const iconButtonRecommendations = [
  {
    id: 'toolbar-icon',
    title: 'Toolbar icon action',
    description:
      'Use IconButton for icon-only tools. Always pass label; the component maps it to title and aria-label.',
    code: `
<IconButton label="刷新" size="icon-sm">
  <RefreshCwIcon size={14} />
</IconButton>
`,
  },
  {
    id: 'visible-boundary',
    title: 'Visible boundary only when needed',
    description:
      'Use outline when the icon sits alone in a sparse area; keep ghost for dense toolbars and row actions.',
    code: `
<IconButton label="复制" size="icon-sm" variant="outline">
  <CopyIcon size={14} />
</IconButton>
`,
  },
]

const fieldRecommendations = [
  {
    id: 'compact-filter',
    title: 'Compact filters',
    description:
      'Use size="sm" for filters, command palettes and dense settings surfaces.',
    code: `
<Input
  size="sm"
  placeholder="搜索组件"
  aria-label="搜索组件"
/>
`,
  },
  {
    id: 'select-with-description',
    title: 'Descriptive select options',
    description:
      'Keep the selected value compact, but put explanatory text inside option descriptions.',
    code: `
<Select
  size="sm"
  value={mode}
  options={[
    { value: 'compact', label: '紧凑', description: '高密度工作界面' },
    { value: 'balanced', label: '均衡', description: '默认桌面界面' },
  ]}
  onChange={setMode}
/>
`,
  },
]

const choiceRecommendations = [
  {
    id: 'quiet-switch',
    title: 'Quiet binary settings',
    description:
      'Use neutral small switches in menus, cards and repeated setting rows so the control does not overpower the label.',
    code: `
<Switch
  size="sm"
  tone="neutral"
  checked={enabled}
  onCheckedChange={setEnabled}
/>
`,
  },
  {
    id: 'segmented-local-mode',
    title: 'Local mode switch',
    description:
      'SegmentedControl is for local peer modes, not primary navigation.',
    code: `
<SegmentedControl
  value={density}
  options={[
    { value: 'regular', label: '常规' },
    { value: 'compact', label: '紧凑' },
  ]}
  onChange={setDensity}
/>
`,
  },
]

const feedbackRecommendations = [
  {
    id: 'action-card',
    title: 'Two-line action prompt',
    description:
      'ActionCard should stay borderless and compact: title, one detail line and right-side icon actions.',
    code: `
<ActionCard
  icon={<CheckIcon size={15} />}
  title="切换工作区？"
  description="后续工具将默认使用该项目。"
  actions={
    <>
      <ActionCardIconButton label="切换">
        <CheckIcon size={14} />
      </ActionCardIconButton>
      <ActionCardIconButton label="忽略">
        <XIcon size={14} />
      </ActionCardIconButton>
    </>
  }
/>
`,
  },
]

const tabsRecommendations = [
  {
    id: 'local-tabs',
    title: 'Local sibling views',
    description:
      'Use Tabs only inside a local task area where every tab belongs to the same object or workflow.',
    code: `
<Tabs defaultValue="preview">
  <TabsList>
    <TabsTrigger value="preview">预览</TabsTrigger>
    <TabsTrigger value="states">状态</TabsTrigger>
  </TabsList>
  <TabsContent value="preview">默认内容界面</TabsContent>
  <TabsContent value="states">加载、空状态、错误、不可用</TabsContent>
</Tabs>
`,
  },
]

export const foundationComponentEntries: ComponentLibraryEntry[] = [
  {
    id: 'button',
    name: 'Button',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: 'components/ui/buttons/Button',
    usage: 'Use for clear commands that need a text label or icon plus text.',
    avoid: 'Avoid for icon-only commands; use IconButton there.',
    recommendations: buttonRecommendations,
    api: [
      {
        name: 'variant',
        description: 'Visual emphasis for text or icon+text commands.',
        type: "'default' | 'outline' | 'secondary' | 'ghost' | 'destructive' | 'link'",
        defaultValue: "'default'",
        recommended: "'default' for primary, 'outline' for secondary",
      },
      {
        name: 'size',
        description: 'Control height and density.',
        type: "'default' | 'sm' | 'lg' | 'icon' | 'icon-sm' | 'icon-lg'",
        defaultValue: "'default'",
        recommended: "'sm' in compact app surfaces",
      },
      {
        name: 'type',
        description: 'HTML button type. Always set it in forms and toolbars.',
        type: "'button' | 'submit' | 'reset'",
        recommended: "'button'",
      },
    ],
    examples: [{ id: 'variants', label: 'Variants', node: <ButtonExamples /> }],
  },
  {
    id: 'icon-button',
    name: 'IconButton',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: 'components/ui/buttons/IconButton',
    usage: 'Use for compact toolbar actions with a stable accessible label.',
    avoid: 'Avoid placing text children here; use Button for text actions.',
    recommendations: iconButtonRecommendations,
    api: [
      {
        name: 'label',
        description: 'Accessible label mapped to aria-label and the default title.',
        type: 'string',
        recommended: 'Required',
      },
      {
        name: 'size',
        description: 'Icon-only density preset.',
        type: "'icon' | 'icon-sm' | 'icon-lg'",
        defaultValue: "'icon'",
        recommended: "'icon-sm' in toolbars",
      },
      {
        name: 'variant',
        description: 'Icon button visual treatment.',
        type: "ButtonProps['variant']",
        defaultValue: "'ghost'",
        recommended: "'ghost' by default, 'outline' when isolated",
      },
    ],
    examples: [{ id: 'toolbar', label: 'Toolbar', node: <IconButtonExamples /> }],
  },
  {
    id: 'fields',
    name: 'Input / Select / Textarea / NumberInput / Picker',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: 'components/ui',
    usage: 'Use for forms, filters, compact settings and editable metadata.',
    avoid: 'Avoid binding directly to IPC DTOs; pass view model values from feature hooks.',
    recommendations: fieldRecommendations,
    examples: [
      { id: 'form-controls', label: 'Form controls', node: <FieldExamples /> },
      { id: 'input-extensions', label: 'Input extensions', node: <InputExtensionExamples /> },
    ],
  },
  {
    id: 'choice-controls',
    name: 'Switch / Checkbox / SegmentedControl',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: 'components/ui',
    usage: 'Use for binary settings, multi-select lists and compact mode switching.',
    avoid: 'Avoid using text buttons for persistent binary state.',
    recommendations: choiceRecommendations,
    examples: [{ id: 'choices', label: 'Choices', node: <ChoiceExamples /> }],
  },
  {
    id: 'feedback',
    name: 'Badge / Panel / ActionCard / Settings',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: 'components/ui',
    usage:
      'Use ActionCard for borderless two-line status or action prompts with neutral icon actions.',
    avoid:
      'Avoid putting long rich content inside ActionCard; keep details to one compact display line.',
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
      { id: 'badges', label: 'Badges', node: <BadgeExamples /> },
      { id: 'panels', label: 'Panels', node: <PanelExamples /> },
      { id: 'settings-layout', label: 'Settings layout', node: <SettingsLayoutExamples /> },
      { id: 'action-card', label: 'Action prompt', node: <ActionCardExamples /> },
    ],
  },
  {
    id: 'layout-primitives',
    name: 'Stack / Inline / List / ScrollArea / CollapsibleNav',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: 'components/ui',
    usage:
      'Use layout primitives to compose dense surfaces before adding feature-specific CSS.',
    avoid:
      'Avoid one-off spacing wrappers when Stack, Inline, List or ScrollArea already express the structure.',
    examples: [{ id: 'layout-primitives', label: 'Layout primitives', node: <LayoutPrimitiveExamples /> }],
  },
  {
    id: 'disclosure-surfaces',
    name: 'Disclosure / ToolDisclosureCard / CollapsibleBlockFrame / CompactToolRow',
    layer: 'UI',
    status: 'ready',
    domain: 'Debug / Tool output',
    source: 'components/ui',
    usage:
      'Use disclosure surfaces for expandable debug, tool, command and timeline detail.',
    avoid:
      'Avoid hand-rolled details panels in debug renderers; choose the smallest disclosure variant that fits.',
    examples: [{ id: 'disclosure-surfaces', label: 'Disclosure surfaces', node: <DisclosureExamples /> }],
  },
  {
    id: 'tabs',
    name: 'Tabs',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: 'components/ui/layout/Tabs',
    usage: 'Use when sibling views share the same local task context.',
    avoid: 'Avoid using tabs as primary app navigation.',
    recommendations: tabsRecommendations,
    examples: [{ id: 'tabs', label: 'Local views', node: <TabsExamples /> }],
  },
]
