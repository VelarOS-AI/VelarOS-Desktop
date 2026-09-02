import {
  claudeAgentPluginResolver,
  codexAgentPluginResolver,
} from '@main/storage/resources/HeavyResourcePluginResolvers'
import { userFacingError } from '@shared/errors/UserFacingError'

import { getEngineDescriptor } from './descriptors'
import type { EngineDescriptor, EngineId } from './types'

/** 让引擎进程只使用对应资源插件交付的可执行文件，不再回落系统 PATH。 */
export function getEnginePluginRuntimeDescriptor(engineId: EngineId): EngineDescriptor {
  const runtime =
    engineId === 'claude-code'
      ? claudeAgentPluginResolver.resolve()
      : engineId === 'codex'
        ? codexAgentPluginResolver.resolve()
        : null
  if (!runtime?.command) {
    throw userFacingError('UNAVAILABLE', '开发引擎插件运行时不可用。', {
      key: 'errors.agentEngine.pluginUnavailable',
    })
  }

  const descriptor = getEngineDescriptor(engineId)
  return {
    ...descriptor,
    connector: { ...descriptor.connector, executable: runtime.command },
  }
}
