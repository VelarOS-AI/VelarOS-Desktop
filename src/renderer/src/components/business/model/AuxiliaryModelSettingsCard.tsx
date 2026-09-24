import { memo, type ReactElement } from 'react'
import { StyleUtils } from '@velaros-ai/ui'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow } from '@velaros-ai/ui/product/layout/Settings'

import type { AuxiliaryModelTaskId } from '@velaros/ipc'

/**
 * 辅助模型功能开关项。
 *
 * 模型分配由数据目录中的配置文件维护，明确配置后开放功能开关。
 */
export interface AuxiliaryModelFeatureToggleItem {
  taskId: AuxiliaryModelTaskId
  title: string
  description: string
  enabled: boolean
  disabled: boolean
  enabledLabel: string
  onEnabledChange: (enabled: boolean) => void
}

export interface AuxiliaryModelSettingsCardProps {
  className?: string
  items: AuxiliaryModelFeatureToggleItem[]
}

function AuxiliaryModelSettingsCardImpl({
  className,
  items,
}: AuxiliaryModelSettingsCardProps): ReactElement {
  return (
    <SettingsCard data-business-auxiliary-model-settings-card className={StyleUtils.cn(className)}>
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
}

export const AuxiliaryModelSettingsCard = memo(AuxiliaryModelSettingsCardImpl)
AuxiliaryModelSettingsCard.displayName = 'AuxiliaryModelSettingsCard'
