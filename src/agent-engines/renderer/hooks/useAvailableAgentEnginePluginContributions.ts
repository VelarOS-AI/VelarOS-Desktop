import { useMemo } from 'react'

import { listAvailableAgentEnginePluginContributions } from '../../shared/pluginContributions'
import { useAppResourcePluginAvailabilitySnapshot } from '@hooks/app/useAppResourcePluginAvailability'

/** 当前已安装并启用的引擎插件贡献；插件目录变化会立即增删对应创建入口。 */
export function useAvailableAgentEnginePluginContributions() {
  const plugins = useAppResourcePluginAvailabilitySnapshot()
  return useMemo(
    () => listAvailableAgentEnginePluginContributions(plugins.availableIds),
    [plugins.availableIds]
  )
}
