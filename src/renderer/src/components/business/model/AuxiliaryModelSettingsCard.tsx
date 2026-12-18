import { memo, type ReactElement } from 'react'
import type { AuxiliaryModelTaskId } from '@velaros/ipc'

import { Select, type SelectOption } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow } from '@velaros-ai/ui/product/layout/Settings'

interface AuxiliaryModelFeatureToggleItem {
  taskId: AuxiliaryModelTaskId
  title: string
  description: string
  enabled: boolean
  disabled?: boolean
  enabledLabel: string
  onEnabledChange: (enabled: boolean) => void
}

export interface AuxiliaryModelSettingsCardProps {
  items: AuxiliaryModelFeatureToggleItem[]
  memory: { label: string; enabled: boolean; onChange: (value: boolean) => void }
  assistantModel: {
    value: string
    options: SelectOption<string>[]
    onChange: (value: string) => void
  }
}

/** 辅助任务开关与后台上下文模型选择。 */
export const AuxiliaryModelSettingsCard = memo(function AuxiliaryModelSettingsCard({
  items,
  memory,
  assistantModel,
}: AuxiliaryModelSettingsCardProps): ReactElement {
  return (
    <SettingsCard data-business-auxiliary-model-settings-card>
      {items.map((item) => (
        <SettingsRow key={item.taskId} title={item.title} description={item.description}>
          {item.taskId === 'assistant' && item.enabled && (
            <Select
              size="sm"
              aria-label={item.title}
              value={assistantModel.value}
              options={assistantModel.options}
              disabled={item.disabled}
              searchable={assistantModel.options.length > 12}
              onChange={assistantModel.onChange}
            />
          )}
          <Switch
            checked={item.enabled}
            disabled={item.disabled}
            size="sm"
            aria-label={item.enabledLabel}
            onCheckedChange={item.onEnabledChange}
          />
        </SettingsRow>
      ))}
      {items.some((item) => item.taskId === 'assistant' && item.enabled) && (
        <SettingsRow title={memory.label}>
          <Switch
            checked={memory.enabled}
            disabled={items.find((item) => item.taskId === 'assistant')?.disabled}
            size="sm"
            aria-label={memory.label}
            onCheckedChange={memory.onChange}
          />
        </SettingsRow>
      )}
    </SettingsCard>
  )
})
