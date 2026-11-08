import { useMemo } from 'react'
import { AuxiliaryModelTaskIds } from '@velaros/ipc'

import type { AuxiliaryModelSettingsCardProps } from '@/components/business/model/AuxiliaryModelSettingsCard'
import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useI18n } from '@/i18n/core/I18nContext'

/** 辅助任务的开关使用统一配置写路径，已打开的会话同步更新。 */
export function useAuxiliaryModelSettings(): AuxiliaryModelSettingsCardProps {
  const { t } = useI18n()
  const { auxiliaryModels, isReady, isSaving, setAuxiliaryModelEnabled } =
    useAppConfig().modelProvider

  return useMemo(
    () => ({
      items: AuxiliaryModelTaskIds.map((taskId) => ({
        taskId,
        title: t(`settings.auxiliaryModelTask.${taskId}.label`),
        description: t(`settings.auxiliaryModelTask.${taskId}.hint`),
        enabled: auxiliaryModels?.[taskId].enabled ?? false,
        disabled: !isReady || isSaving,
        enabledLabel: t(`settings.auxiliaryModelTask.${taskId}.enabledLabel`),
        onEnabledChange: (enabled: boolean): void => {
          void setAuxiliaryModelEnabled(taskId, enabled)
        },
      })),
    }),
    [auxiliaryModels, isReady, isSaving, setAuxiliaryModelEnabled, t]
  )
}
