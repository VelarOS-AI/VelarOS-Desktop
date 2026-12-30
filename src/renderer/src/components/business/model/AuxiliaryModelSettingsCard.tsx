import type { AuxiliaryModelConfig } from '@velaros/ipc'
import { memo, type ReactElement, useId } from 'react'

import { Select, type SelectOption } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import styles from '@/styles/components/business/model/AuxiliaryModelSettingsCard.module.css'
import { SettingsCard, SettingsRow } from '@velaros-ai/ui/product/layout/Settings'

interface AuxiliarySwitch {
  label: string
  description: string
  enabled: boolean
  disabled: boolean
  onChange: (value: boolean) => void
}

export interface AuxiliaryModelSettingsCardProps {
  assistant: AuxiliarySwitch & {
    value: string
    options: SelectOption<string>[]
    onSelect: (value: string) => void
    depth: {
      label: string
      value: AuxiliaryModelConfig['reasoningLevel']
      options: SelectOption<AuxiliaryModelConfig['reasoningLevel']>[]
      onChange: (level: AuxiliaryModelConfig['reasoningLevel']) => void
    }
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
  const depthId = useId()
  return (
    <SettingsCard data-business-auxiliary-model-settings-card>
      <SettingsRow title={assistant.label} description={assistant.description}>
        {assistant.enabled && (
          <>
            <Select
              size="sm"
              aria-label={assistant.label}
              value={assistant.value}
              options={assistant.options}
              disabled={assistant.disabled}
              searchable={assistant.options.length > 12}
              onChange={assistant.onSelect}
            />
            <label className={styles.depth} htmlFor={depthId}>
              {assistant.depth.label}
            </label>
            <Select
              size="sm"
              className={styles.depth}
              id={depthId}
              value={assistant.depth.value}
              options={assistant.depth.options}
              disabled={assistant.disabled}
              onChange={assistant.depth.onChange}
            />
          </>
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
          <SettingsRow key={setting.label} title={setting.label} description={setting.description}>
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
