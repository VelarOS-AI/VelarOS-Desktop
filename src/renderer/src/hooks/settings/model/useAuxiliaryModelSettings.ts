import { useMemo } from 'react'

import { ToggleableAuxiliaryModelTaskIds } from '@velaros/ipc'

import type {
  AuxiliaryModelFeatureToggleItem,
  AuxiliaryModelSettingsCardProps,
} from '@components/business/model'
import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { useI18n } from '@/i18n'

/**
 * 带用户可见功能开关的辅助模型任务。
 *
 * 清单单源在 IPC 契约（`ToggleableAuxiliaryModelTaskIds`）——**类型上只有它们带 `enabled`**，
 * 所以这里不会再出现"设置页列了三个、契约只认两个"的漂移。其余辅助任务（Git 文案 / 子 Agent
 * 指导转发 / 会话转交简报 / 官网工作区派发 / 编辑器补全）始终跟随主模型，没有独立启用开关。
 */
export function useAuxiliaryModelSettings(): AuxiliaryModelSettingsCardProps {
  const { t } = useI18n()
  const { auxiliaryModels, setAuxiliaryModelEnabled } = useAppConfig().modelProvider

  return useMemo(
    (): AuxiliaryModelSettingsCardProps => ({
      items: ToggleableAuxiliaryModelTaskIds.map((taskId): AuxiliaryModelFeatureToggleItem => ({
        taskId,
        title: t(`settings.auxiliaryModelTask.${taskId}.label`),
        description: t(`settings.auxiliaryModelTask.${taskId}.hint`),
        enabled: auxiliaryModels[taskId].enabled,
        enabledLabel: t(`settings.auxiliaryModelTask.${taskId}.enabledLabel`),
        onEnabledChange: (enabled: boolean) => {
          void setAuxiliaryModelEnabled(taskId, enabled)
        },
      })),
    }),
    [auxiliaryModels, setAuxiliaryModelEnabled, t]
  )
}
