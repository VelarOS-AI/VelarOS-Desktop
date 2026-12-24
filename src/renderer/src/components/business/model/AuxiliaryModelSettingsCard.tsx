import { memo, type ReactElement } from 'react'

import { Select, type SelectOption } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow } from '@velaros-ai/ui/product/layout/Settings'

interface AuxiliarySwitch {
  label: string
  enabled: boolean
  disabled: boolean
  onChange: (value: boolean) => void
}

export interface AuxiliaryModelSettingsCardProps {
  assistant: AuxiliarySwitch & {
    description: string
    value: string
    options: SelectOption<string>[]
    onSelect: (value: string) => void
  }
  memory?: AuxiliarySwitch
}

/** 所有后台任务共用一个模型，自动写入记忆有独立开关。 */
export const AuxiliaryModelSettingsCard = memo(function AuxiliaryModelSettingsCard({
  assistant,
  memory,
}: AuxiliaryModelSettingsCardProps): ReactElement {
  return (
    <SettingsCard data-business-auxiliary-model-settings-card>
      <SettingsRow title={assistant.label} description={assistant.description}>
        {assistant.enabled && (
          <Select
            size="sm"
            aria-label={assistant.label}
            value={assistant.value}
            options={assistant.options}
            disabled={assistant.disabled}
            searchable={assistant.options.length > 12}
            onChange={assistant.onSelect}
          />
        )}
        <Switch
          checked={assistant.enabled}
          disabled={assistant.disabled}
          size="sm"
          aria-label={assistant.label}
          onCheckedChange={assistant.onChange}
        />
      </SettingsRow>
      {assistant.enabled && memory && (
        <SettingsRow title={memory.label}>
          <Switch
            checked={memory.enabled}
            disabled={memory.disabled}
            size="sm"
            aria-label={memory.label}
            onCheckedChange={memory.onChange}
          />
        </SettingsRow>
      )}
    </SettingsCard>
  )
})
