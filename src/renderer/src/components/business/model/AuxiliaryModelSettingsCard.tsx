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
  suggestions: AuxiliarySwitch
  skillCapture: AuxiliarySwitch
}

/** 下一步建议跟随辅助模型，关闭建议不影响工作简报。 */
export const AuxiliaryModelSettingsCard = memo(function AuxiliaryModelSettingsCard({
  assistant,
  suggestions,
  skillCapture,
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
      {assistant.enabled &&
        [suggestions, skillCapture].map((setting) => (
          <SettingsRow key={setting.label} title={setting.label}>
            <Switch
              checked={setting.enabled}
              disabled={setting.disabled}
              size="sm"
              aria-label={setting.label}
              onCheckedChange={setting.onChange}
            />
          </SettingsRow>
        ))}
    </SettingsCard>
  )
})
