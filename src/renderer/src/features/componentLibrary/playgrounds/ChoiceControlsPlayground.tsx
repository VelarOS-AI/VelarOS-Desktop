import { type ReactElement,useState } from 'react'

import {
  Checkbox,
  Panel,
  SegmentedControl,
  Stack,
  Switch,
  Text,
} from '@velaros/ui-foundation'
import { SettingsCard, SettingsRow } from '@velaros/ui-velar'

import { useI18n } from '@/i18n/core/I18nProvider'

const densityOptions = [
  { value: 'comfortable', label: 'comfortable' },
  { value: 'compact', label: 'compact' },
  { value: 'minimal', label: 'minimal' },
]

export const choiceControlsPlaygroundCode = `
// Switch + Checkbox + SegmentedControl — mirror PermissionToggleCard / TeamModelMatrixCard patterns.
`.trim()

export function ChoiceControlsPlayground(): ReactElement {
  const { locale } = useI18n()
  const isZh = locale === 'zh-CN'
  const [plan, setPlan] = useState(true)
  const [notify, setNotify] = useState(false)
  const [density, setDensity] = useState('compact')

  return (
    <Stack gap="md">
      <SettingsCard>
        <SettingsRow
          title={isZh ? 'Switch（规划）' : 'Switch (plan)'}
          description={
            isZh ? '对应 ChatInput 菜单行等 neutral Switch' : 'e.g. ChatInput menu neutral Switch'
          }
        >
          <Switch size="sm" tone="neutral" checked={plan} onCheckedChange={setPlan} />
        </SettingsRow>
        <SettingsRow
          title={isZh ? 'Checkbox' : 'Checkbox'}
          description={isZh ? 'ToolCatalogPanel 行尾 size="sm"' : 'ToolCatalogPanel row, size="sm"'}
        >
          <Checkbox
            size="sm"
            checked={notify}
            onCheckedChange={setNotify}
            aria-label={isZh ? '通知' : 'Notify'}
          />
        </SettingsRow>
        <SettingsRow
          title={isZh ? 'SegmentedControl' : 'SegmentedControl'}
          description={
            isZh ? 'TeamModelMatrixCard 策略头等' : 'TeamModelMatrixCard strategy header'
          }
        >
          <SegmentedControl value={density} options={densityOptions} onChange={setDensity} />
        </SettingsRow>
      </SettingsCard>
      <Panel variant="inset">
        <Text tone="caption">
          {isZh ? '当前：' : 'State: '}
          plan={String(plan)} · notify={String(notify)} · density={density}
        </Text>
      </Panel>
    </Stack>
  )
}
