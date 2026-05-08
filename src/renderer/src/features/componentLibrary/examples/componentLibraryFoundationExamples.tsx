import { useState, type ReactElement } from 'react'
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  MoreHorizontalIcon,
  PlayIcon,
  RefreshCwIcon,
  SearchIcon,
  SettingsIcon,
} from 'lucide-react'
import { useI18n } from '@/i18n'
import {
  Badge,
  Button,
  Checkbox,
  IconButton,
  Inline,
  Input,
  Panel,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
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
    examples: [{ id: 'toolbar', label: 'Toolbar', node: <IconButtonExamples /> }],
  },
  {
    id: 'fields',
    name: 'Input / Select / Textarea',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: 'components/ui',
    usage: 'Use for forms, filters, compact settings and editable metadata.',
    avoid: 'Avoid binding directly to IPC DTOs; pass view model values from feature hooks.',
    examples: [{ id: 'form-controls', label: 'Form controls', node: <FieldExamples /> }],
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
    examples: [{ id: 'choices', label: 'Choices', node: <ChoiceExamples /> }],
  },
  {
    id: 'feedback',
    name: 'Badge / Panel',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: 'components/ui',
    usage: 'Use for lightweight status, grouped content and contained secondary context.',
    avoid: 'Avoid nested panels; use full-width sections or simpler grouping.',
    examples: [
      { id: 'badges', label: 'Badges', node: <BadgeExamples /> },
      { id: 'panels', label: 'Panels', node: <PanelExamples /> },
    ],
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
    examples: [{ id: 'tabs', label: 'Local views', node: <TabsExamples /> }],
  },
]
