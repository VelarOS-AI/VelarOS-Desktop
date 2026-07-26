import type { ProviderScriptRegistryPort } from '@velaros-ai/model-runtime'

import { BuiltinProvider } from '../../tools/BuiltinProvider'
import { ToolBootstrap } from '../../tools/ToolBootstrap'
import { ToolRegistry } from '../../tools/ToolRegistry'

/** 工具注册表与内置工具引导器（执行 runtime、web 会话工具与 ToolService 共用同一份）。 */
export function assembleTools(providerScriptRegistry: ProviderScriptRegistryPort) {
  const toolRegistry = new ToolRegistry()
  const toolBootstrap = new ToolBootstrap(toolRegistry, [
    new BuiltinProvider(providerScriptRegistry),
  ])
  return { toolRegistry, toolBootstrap }
}
