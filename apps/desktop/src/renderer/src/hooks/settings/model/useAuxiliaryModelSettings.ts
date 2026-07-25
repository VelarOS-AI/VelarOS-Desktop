import { useMemo } from 'react'
import type { AuxiliaryModelTaskId } from '@velaros-ai/core/types'

import type {
  AuxiliaryModelFeatureToggleItem,
  AuxiliaryModelSettingsCardProps,
} from '@components/business/model'
import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useI18n } from '@/i18n'

/**
 * 带用户可见功能开关的辅助模型任务。
 *
 * 其余辅助任务（Git 文案 / 子 Agent 指导转发 / 会话转交简报 / 官网工作区派发 / 编辑器补全）
 * 始终跟随主模型，且没有独立启用开关，因此不在设置页出现——模型分配已收口到 config 文件。
 */
const ToggleableAuxiliaryModelTasks: readonly AuxiliaryModelTaskId[] = [
  'thinkingTranslation',
  'chatSuggestions',
]

export function useAuxiliaryModelSettings(): AuxiliaryModelSettingsCardProps {
  const { t } = useI18n()
  const { auxiliaryModels, thinking, setAuxiliaryModelConfig } = useSystemConfig().modelProvider

  return useMemo(
    (): AuxiliaryModelSettingsCardProps => ({
      items: ToggleableAuxiliaryModelTasks.map((taskId): AuxiliaryModelFeatureToggleItem => {
        const base = {
          taskId,
          title: t(`settings.auxiliaryModelTask.${taskId}.label`),
          description: t(`settings.auxiliaryModelTask.${taskId}.hint`),
        }

        if (taskId === 'thinkingTranslation')
          return {
            ...base,
            enabled: thinking.autoTranslateThinking,
            enabledLabel: t('settings.thinkingAutoTranslateLabel'),
            onEnabledChange: (enabled: boolean) => {
              void thinking.setAutoTranslateThinking(enabled)
            },
          }

        return {
          ...base,
          enabled: auxiliaryModels[taskId].enabled ?? true,
          enabledLabel: t('settings.auxiliaryModelTask.chatSuggestions.enabledLabel'),
          onEnabledChange: (enabled: boolean) => {
            void setAuxiliaryModelConfig(taskId, { enabled })
          },
        }
      }),
    }),
    [auxiliaryModels, setAuxiliaryModelConfig, t, thinking]
  )
}
