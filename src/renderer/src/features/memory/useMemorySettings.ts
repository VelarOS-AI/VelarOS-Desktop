// 设置页只管理记忆开关与提供方连接，人员记忆由成员页独立读取。
import { useCallback } from 'react'
import type { PersonMemoryProviderId, SystemMemoryConfig } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'

const log = Log.tag('memory-settings')

export function useMemorySettings() {
  const memoryConfig = useAppConfig().memory
  const { config, setConfig } = memoryConfig
  const updateConfig = useCallback(
    async (patch: Partial<SystemMemoryConfig>): Promise<boolean> => {
      try {
        Result.unwrap(await setConfig(patch))
        return true
      } catch (error) {
        // 配置域自身保留读写错误；此处不发布未经 Main 确认的配置。
        log.caught('Failed to update person memory configuration', error)
        return false
      }
    },
    [setConfig]
  )

  return {
    provider: config?.provider ?? 'local',
    apiKey: config?.mem0.apiKey ?? '',
    enabled: config?.enabled ?? false,
    configStatus: memoryConfig,
    setEnabled: (enabled: boolean): void => {
      void updateConfig({ enabled })
    },
    setProvider: (provider: PersonMemoryProviderId): void => {
      void updateConfig({ provider })
    },
    saveApiKey: (value: string): Promise<boolean> =>
      updateConfig({ mem0: { apiKey: value.trim() } }),
  }
}
