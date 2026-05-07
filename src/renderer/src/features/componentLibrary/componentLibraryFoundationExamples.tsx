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
import type { ComponentLibraryEntry } from './componentLibraryTypes'

function ButtonExamples(): ReactElement {
  return (
    <Stack gap="sm">
      <Inline gap="sm" wrap="wrap">
        <Button type="button">
          <PlayIcon size={15} />
          Run
        </Button>
        <Button type="button" variant="outline">
          <DownloadIcon size={15} />
          Export
        </Button>
        <Button type="button" variant="secondary">
          <RefreshCwIcon size={15} />
          Refresh
        </Button>
        <Button type="button" variant="ghost">
          <SettingsIcon size={15} />
          Configure
        </Button>
      </Inline>
      <Inline gap="sm" wrap="wrap">
        <Button type="button" size="sm" variant="outline">
          Small
        </Button>
        <Button type="button" size="lg">
          Large action
        </Button>
        <Button type="button" variant="destructive">
          Remove
        </Button>
        <Button type="button" disabled>
          Disabled
        </Button>
      </Inline>
    </Stack>
  )
}

function IconButtonExamples(): ReactElement {
  return (
    <Inline gap="sm" wrap="wrap">
      <IconButton label="Copy" variant="outline">
        <CopyIcon size={15} />
      </IconButton>
      <IconButton label="Search" size="icon-sm">
        <SearchIcon size={14} />
      </IconButton>
      <IconButton label="More actions">
        <MoreHorizontalIcon size={15} />
      </IconButton>
      <IconButton label="Disabled action" disabled>
        <RefreshCwIcon size={15} />
      </IconButton>
    </Inline>
  )
}

function FieldExamples(): ReactElement {
  const [mode, setMode] = useState('balanced')

  return (
    <Stack gap="sm">
      <Inline gap="sm" wrap="wrap">
        <Input defaultValue="VelarOS Desktop" aria-label="Name" />
        <Input placeholder="Search components" size="sm" aria-label="Search components" />
      </Inline>
      <Select
        value={mode}
        size="sm"
        options={[
          { value: 'compact', label: 'Compact', description: 'Dense work surfaces' },
          { value: 'balanced', label: 'Balanced', description: 'Default desktop surfaces' },
          { value: 'quiet', label: 'Quiet', description: 'Low emphasis controls' },
        ]}
        onChange={setMode}
      />
      <Textarea
        defaultValue="Use compact copy for repeated operational surfaces. Keep long text in panels, not controls."
        aria-label="Notes"
        rows={3}
      />
    </Stack>
  )
}

function ChoiceExamples(): ReactElement {
  const [enabled, setEnabled] = useState(true)
  const [checked, setChecked] = useState(true)
  const [density, setDensity] = useState<'regular' | 'compact'>('regular')

  return (
    <Stack gap="sm">
      <Inline gap="sm" wrap="wrap">
        <Switch checked={enabled} onCheckedChange={setEnabled} />
        <Switch checked={false} disabled />
        <Checkbox checked={checked} onCheckedChange={setChecked} aria-label="Include changes" />
        <Checkbox checked={false} disabled aria-label="Disabled option" />
      </Inline>
      <SegmentedControl
        value={density}
        options={[
          { value: 'regular', label: 'Regular' },
          { value: 'compact', label: 'Compact' },
        ]}
        onChange={setDensity}
      />
    </Stack>
  )
}

function BadgeExamples(): ReactElement {
  return (
    <Inline gap="sm" wrap="wrap">
      <Badge>Ready</Badge>
      <Badge variant="secondary">Draft</Badge>
      <Badge variant="outline">Preview</Badge>
      <Badge variant="destructive">Blocked</Badge>
    </Inline>
  )
}

function PanelExamples(): ReactElement {
  return (
    <Stack gap="sm">
      <Panel variant="strong">
        <Stack gap="xs">
          <strong>Strong panel</strong>
          <span>Use for primary grouped content.</span>
        </Stack>
      </Panel>
      <Panel variant="inset">
        <Inline gap="sm" wrap="wrap">
          <CheckIcon size={15} />
          <span>Inset surfaces keep secondary states quiet.</span>
        </Inline>
      </Panel>
    </Stack>
  )
}

function TabsExamples(): ReactElement {
  return (
    <Tabs defaultValue="preview">
      <TabsList>
        <TabsTrigger value="preview">Preview</TabsTrigger>
        <TabsTrigger value="states">States</TabsTrigger>
        <TabsTrigger value="notes">Notes</TabsTrigger>
      </TabsList>
      <TabsContent value="preview">Default content surface</TabsContent>
      <TabsContent value="states">Loading, empty, error, disabled</TabsContent>
      <TabsContent value="notes">Keep labels short in compact panels</TabsContent>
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
    source: 'components/ui/Button',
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
    source: 'components/ui/IconButton',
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
    source: 'components/ui/Tabs',
    usage: 'Use when sibling views share the same local task context.',
    avoid: 'Avoid using tabs as primary app navigation.',
    examples: [{ id: 'tabs', label: 'Local views', node: <TabsExamples /> }],
  },
]
