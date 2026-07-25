import { memo, type ReactElement } from 'react'
import type { AuxiliaryModelTaskId } from '@velaros-ai/core/types'
import { StyleUtils } from '@velaros-ai/ui'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow } from '@velaros-ai/ui/product/layout/Settings'

/**
 * 辅助模型功能开关项。
 *
 * 模型分配已收口到数据根 config 文件（缺省跟随主模型），设置页只保留功能启用开关。
 */
export interface AuxiliaryModelFeatureToggleItem {
  taskId: AuxiliaryModelTaskId
  title: string
  description: string
  enabled: boolean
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
