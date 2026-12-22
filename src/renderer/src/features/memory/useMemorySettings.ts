// 设置页保存记忆开关、本机用户与成员的提供方以及共享连接。
import { useCallback } from 'react'
import type { MemoryProviderId, SystemMemoryConfig } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { rendererIpc } from '@/ipc'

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
        log.caught('Failed to update memory configuration', error)
        return false
      }
    },
    [setConfig]
  )

  return {
    provider: config?.provider ?? 'local',
    userProvider: config?.userProvider ?? 'local',
    apiKey: config?.mem0.apiKey ?? '',
    enabled: config?.enabled ?? false,
    configStatus: memoryConfig,
    setEnabled: (enabled: boolean): void => {
      void updateConfig({ enabled })
    },
    setProvider: (key: 'provider' | 'userProvider', provider: MemoryProviderId): void => {
      void updateConfig({ [key]: provider })
    },
    verifyApiKey: async (apiKey: string): Promise<boolean> => {
      Result.unwrap(await rendererIpc.settings.verifyMemoryApiKey(apiKey))
      return apiKey === config?.mem0.apiKey || updateConfig({ mem0: { apiKey } })
    },
    clearApiKey: (): Promise<boolean> => updateConfig({ mem0: { apiKey: '' } }),
  }
}
