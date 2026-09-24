import { isDesktopAuxiliaryModelConfigured } from '@shared/model/DesktopModelCatalog'
import { useMemo } from 'react'

import { ToggleableAuxiliaryModelTaskIds } from '@velaros/ipc'

import type {
  AuxiliaryModelFeatureToggleItem,
  AuxiliaryModelSettingsCardProps,
} from '@components/business/model'
import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { useI18n } from '@/i18n'

/** 已配置辅助模型后才开放功能开关。 */
export function useAuxiliaryModelSettings(): AuxiliaryModelSettingsCardProps {
  const { t } = useI18n()
  const { auxiliaryModels, setAuxiliaryModelEnabled } = useAppConfig().modelProvider

  return useMemo(
    (): AuxiliaryModelSettingsCardProps => ({
      items: ToggleableAuxiliaryModelTaskIds.map((taskId): AuxiliaryModelFeatureToggleItem => ({
        taskId,
        title: t(`settings.auxiliaryModelTask.${taskId}.label`),
        description: isDesktopAuxiliaryModelConfigured(auxiliaryModels[taskId])
          ? t(`settings.auxiliaryModelTask.${taskId}.hint`)
          : t('settings.auxiliaryModelNotConfigured'),
        enabled:
          isDesktopAuxiliaryModelConfigured(auxiliaryModels[taskId]) &&
          auxiliaryModels[taskId].enabled,
        disabled: !isDesktopAuxiliaryModelConfigured(auxiliaryModels[taskId]),
        enabledLabel: t(`settings.auxiliaryModelTask.${taskId}.enabledLabel`),
        onEnabledChange: (enabled: boolean) => {
          void setAuxiliaryModelEnabled(taskId, enabled)
        },
      })),
    }),
    [auxiliaryModels, setAuxiliaryModelEnabled, t]
  )
}
