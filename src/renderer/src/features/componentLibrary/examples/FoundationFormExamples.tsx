import { type ReactElement,useState } from 'react'
import { ListChecksIcon } from '@phosphor-icons/react'

import {
  Checkbox,
  FileTypeIcon,
  Flex,
  Inline,
  Input,
  Label,
  NumberInput,
  Panel,
  Paragraph,
  Picker,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  Title,
} from '@velaros/ui-foundation'
import { SettingsCard, SettingsRow } from '@velaros/ui-velar'

import { useIsChinese } from '@/features/componentLibrary/examples/foundationExampleHooks'
import {
  ChoiceControlsPlayground,
  choiceControlsPlaygroundCode,
} from '@/features/componentLibrary/playgrounds'
import { useI18n } from '@/i18n/core/I18nProvider'

function MemoryKindSelectFieldPreview(): ReactElement {
  const [kind, setKind] = useState<'note' | 'fact'>('note')
  const { t } = useI18n()

  return (
    <Stack gap="xs" className="max-w-[400px]">
      <Text tone="caption">{t('chat.memoryCardKind')}</Text>
      <Select
        size="sm"
        value={kind}
        options={[
          { value: 'note', label: t('componentLibrary.exampleFormKindNote') },
          { value: 'fact', label: t('componentLibrary.exampleFormKindFact') },
        ]}
        onChange={(value) => setKind(value)}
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
  const { t } = useI18n()

  return (
    <SettingsCard>
      <SettingsRow
        title={t('componentLibrary.exampleFormPermissionTitle')}
        description={t('componentLibrary.exampleFormPermissionDescription')}
      >
        <Switch checked={checked} size="sm" onCheckedChange={setChecked} />
      </SettingsRow>
    </SettingsCard>
  )
}

function TeamStrategySegmentPreview(): ReactElement {
  const [strategy, setStrategy] = useState<'cost' | 'speed'>('cost')
  const { t } = useI18n()

  return (
    <SettingsCard>
      <Inline justify="between" align="center" gap="md" wrap="wrap">
        <Text>{t('componentLibrary.exampleFormTeamRouting')}</Text>
        <SegmentedControl
          value={strategy}
          options={[
            { value: 'cost', label: 'Cost' },
            { value: 'speed', label: 'Speed' },
          ]}
          onChange={(value) => setStrategy(value)}
        />
      </Inline>
    </SettingsCard>
  )
}

function ToolCatalogCheckboxRowPreview(): ReactElement {
  const [enabled, setEnabled] = useState(true)
  const { t } = useI18n()

  return (
    <Flex justify="between" align="start" gap="md">
      <Stack gap="xs">
        <Title level={5}>{t('componentLibrary.exampleFormFilesystemRead')}</Title>
        <Paragraph tone="secondary" spacing="none">
          {t('componentLibrary.exampleFormToolDensityDescription')}
        </Paragraph>
      </Stack>
      <Checkbox
        checked={enabled}
        size="sm"
        onCheckedChange={setEnabled}
        aria-label={t('componentLibrary.exampleFormEnableTool')}
      />
    </Flex>
  )
}

function MemorySearchInputPreview(): ReactElement {
  const { t } = useI18n()

  return (
    <Input
      size="sm"
      placeholder={t('memory.searchPlaceholder')}
      aria-label={t('memory.sectionSearchAriaLabel')}
      defaultValue=""
    />
  )
}

export function ChoiceGeneralComposerMenuSwitchPreview(): ReactElement {
  const [plan, setPlan] = useState(true)
  const isZh = useIsChinese()

  return (
    <Panel variant="inset" className="max-w-[320px]">
      <Flex align="center" gap="sm">
        <ListChecksIcon size={14} />
        <Text className="min-w-0 flex-1">
          {isZh ? '规划模式（ChatInput 菜单行）' : 'Plan mode (ChatInput menu row)'}
        </Text>
        <Switch size="sm" tone="neutral" checked={plan} onCheckedChange={setPlan} />
      </Flex>
    </Panel>
  )
}

export function InputExtensionExamples(): ReactElement {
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

export const fieldRecommendations = [
  {
    id: 'compact-filter',
    title: 'Popover filter field',
    description:
      'Same as MemorySettingsPanel / SkillSettingsPanel search popovers: Input size="sm" with localized placeholder.',
    preview: <MemorySearchInputPreview />,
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

export const choiceRecommendations = [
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

export { ChoiceControlsPlayground, choiceControlsPlaygroundCode }
