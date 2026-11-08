import { memo, type ReactElement } from 'react'
import type { AuxiliaryModelTaskId } from '@velaros/ipc'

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
}

/** 控制思考翻译与下一步建议的自动执行。 */
export const AuxiliaryModelSettingsCard = memo(function AuxiliaryModelSettingsCard({
  items,
}: AuxiliaryModelSettingsCardProps): ReactElement {
  return (
    <SettingsCard data-business-auxiliary-model-settings-card>
      {items.map((item) => (
        <SettingsRow key={item.taskId} title={item.title} description={item.description}>
          <Switch
            checked={item.enabled}
            disabled={item.disabled}
            size="sm"
            aria-label={item.enabledLabel}
            onCheckedChange={item.onEnabledChange}
          />
        </SettingsRow>
      ))}
    </SettingsCard>
  )
})
