import type { ProviderScriptRegistryPort } from '@velaros-ai/model'

import { BuiltinProvider } from '../../../tools/BuiltinProvider'
import { ToolBootstrap } from '../../../tools/ToolBootstrap'
import { ToolRegistry } from '../../../tools/ToolRegistry'

/** 旧 Mod 工具注册表与内置工具引导器。 */
export function assembleTools(_providerScriptRegistry: ProviderScriptRegistryPort) {
  const toolRegistry = new ToolRegistry()
  const toolBootstrap = new ToolBootstrap(toolRegistry, [new BuiltinProvider()])
  return { toolRegistry, toolBootstrap }
}
