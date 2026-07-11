import { type ReactElement, useState } from 'react'
import { ListChecksIcon } from '@phosphor-icons/react'

import { FileTypeIcon } from '@velaros/ui/primitives/display/FileTypeIcon'
import { Label } from '@velaros/ui/primitives/display/Label'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Title } from '@velaros/ui/primitives/display/Title'
import { CalendarDatePicker } from '@velaros/ui/primitives/forms/Calendar'
import { Checkbox } from '@velaros/ui/primitives/forms/Checkbox'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { NumberInput } from '@velaros/ui/primitives/forms/NumberInput'
import { Picker } from '@velaros/ui/primitives/forms/Picker'
import { SegmentedControl } from '@velaros/ui/primitives/forms/SegmentedControl'
import { Select } from '@velaros/ui/primitives/forms/Select'
import { Switch } from '@velaros/ui/primitives/forms/Switch'
import { TextSelect } from '@velaros/ui/primitives/forms/TextSelect'
import { Textarea } from '@velaros/ui/primitives/forms/Textarea'
import { TimePicker } from '@velaros/ui/primitives/forms/TimePicker'
import { Flex } from '@velaros/ui/primitives/layout/Flex'
import { Inline } from '@velaros/ui/primitives/layout/Inline'
import { Panel } from '@velaros/ui/primitives/layout/Panel'
import { Stack } from '@velaros/ui/primitives/layout/Stack'
import { SettingsCard, SettingsRow } from '@velaros/ui/product/layout/Settings'

import {
  ChoiceControlsPlayground,
  choiceControlsPlaygroundCode,
} from '@/features/componentLibrary/playgrounds'
import { useI18n } from '@/i18n'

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
  const { t } = useI18n()

  return (
    <Textarea
      rows={3}
      size="sm"
      aria-label={t('componentLibrary.formExample.notesAria')}
      defaultValue={t('componentLibrary.formExample.notesDefault')}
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

function ThinkingDepthSegmentPreview(): ReactElement {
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

function ScheduledTaskDatePickerPreview(): ReactElement {
  const [dateValue, setDateValue] = useState<Nullable<string>>('2026-07-03')
  const [timeValue, setTimeValue] = useState('09:00')

  return (
    <Stack gap="xs" className="max-w-[320px]">
      <Text tone="caption">Scheduled task anchor</Text>
      <Inline gap="xs" className="grid grid-cols-[minmax(0,1fr)_112px]">
        <CalendarDatePicker value={dateValue} onChange={setDateValue} />
        <TimePicker
          value={timeValue}
          disabled={!dateValue}
          aria-label="Scheduled task time"
          onChange={setTimeValue}
        />
      </Inline>
    </Stack>
  )
}

export function ChoiceGeneralComposerMenuSwitchPreview(): ReactElement {
  const [plan, setPlan] = useState(true)
  const { t } = useI18n()

  return (
    <Panel variant="inset" className="max-w-[320px]">
      <Flex align="center" gap="sm">
        <ListChecksIcon size={14} />
        <Text className="min-w-0 flex-1">{t('componentLibrary.formExample.planModeCaption')}</Text>
        <Switch size="sm" tone="neutral" checked={plan} onCheckedChange={setPlan} />
      </Flex>
    </Panel>
  )
}

export function InputExtensionExamples(): ReactElement {
  const [count, setCount] = useState(3)
  const [editor, setEditor] = useState('vscode')
  const [model, setModel] = useState('gpt-5.4')
  const { t } = useI18n()

  return (
    <Stack gap="sm">
      <Inline gap="sm" wrap="wrap">
        <Label htmlFor="library-number-input">{t('componentLibrary.formExample.stepsLabel')}</Label>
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
          title={t('componentLibrary.formExample.defaultEditorTitle')}
          icon={<FileTypeIcon fileName="app.tsx" size={14} />}
          options={[
            { value: 'vscode', label: 'Visual Studio Code' },
            { value: 'cursor', label: 'Cursor' },
            { value: 'zed', label: 'Zed' },
          ]}
          onChange={setEditor}
        />
        <TextSelect
          className="w-[220px]"
          label={t('chat.selectModel')}
          value={model}
          options={[
            { value: 'gpt-5.4', label: 'GPT-5.4' },
            { value: 'gpt-5.4-mini', label: 'GPT-5.4 mini' },
            { value: 'gpt-5.3-codex', label: 'GPT-5.3 Codex' },
          ]}
          loading={false}
          onChange={setModel}
          onCommit={(nextValue) => setModel(nextValue ?? '')}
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
    title: '长文本字段',
    description: '与 MemoryEditDialog 正文一致：Textarea 使用 size="sm"，承载多行用户输入。',
    preview: <MemoryNotesTextareaPreview />,
    code: `// components/settings/memory/MemoryEditDialog.tsx
<Textarea
  rows={4}
  value={draft.summary}
  onChange={(event) => onDraftChange({ summary: event.target.value })}
/>`,
  },
  {
    id: 'calendar-date-picker',
    title: 'Scheduled task date anchor',
    description:
      'Use CalendarDatePicker for the date anchor and TimePicker for the timestamp time; keep them as two controls inside the same form field.',
    preview: <ScheduledTaskDatePickerPreview />,
    code: `// features/tasks/components/ScheduleDraftFields.tsx
<div className={styles.scheduleDateTimePair}>
  <CalendarDatePicker
    value={dateValue}
    onChange={(nextDate) => updateTimestamp(nextDate, timeValue)}
  />
  <TimePicker
    value={timeValue}
    onChange={(nextTime) => updateTimestamp(dateValue, nextTime)}
  />
</div>`,
  },
  {
    id: 'settings-memory-and-model-forms',
    title: '设置页：记忆 / 模型 / 系统表单串联',
    description:
      'MemoryOverviewPanel、ModelSelectionControl、ModelProviderConfigCard、ModelSettingsStatusBlock、DefaultEditorSelectRow、SystemPromptAppendField 等在同一段设置密度下复用本节登记的 Input / Select / Textarea / SettingsRow，可作为密集设置参考实现，无需再拆额外目录叶子节点。',
    code: `// 详见 components/business 下 MemoryOverviewPanel、ModelSelectionControl、ModelProviderConfigCard 等参考实现。`,
  },
]

export const choiceRecommendations = [
  {
    id: 'quiet-switch',
    title: 'Permission row switch',
    description:
      '与 PermissionToggleCard 一致：SettingsRow + Switch size="sm"，成组设置场景不覆写 tone。',
    preview: <PermissionSwitchRowPreview />,
    code: `// components/business/system/PermissionToggleCard.tsx
<SettingsRow title={item.title} description={item.description}>
  <Switch checked={item.checked} disabled={item.disabled} size="sm" onCheckedChange={item.onChange} />
</SettingsRow>`,
  },
  {
    id: 'segmented-local-mode',
    title: '设置卡片内的策略切换',
    description:
      '与 TeamModelMatrixCard 一致：标题旁放 SegmentedControl，搭配紧凑排版；不要当成应用级导航。',
    preview: <ThinkingDepthSegmentPreview />,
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
    description: '与 ToolCatalogPanel 一致：密集工具行末尾放 Checkbox size="sm"，与堆叠文案对齐。',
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
