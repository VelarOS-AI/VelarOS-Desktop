import type { ProviderScriptRegistryPort } from '@velaros-ai/model-runtime'

import { createWebTools } from './collections/richOutput/Collection'
import type { ToolProvider, ToolRegistration } from './Provider'
import { AllToolCollections, resolveToolCategoryId } from './ToolCollections'

/**
 * 内置工具 provider。
 *
 * ToolBootstrap 只认识 provider；这个类负责把 ToolCollections 中的内置工具
 * 展平成注册记录，让未来插件 provider 可以复用同一套注册流程。
 */
class BuiltinProvider implements ToolProvider {
  /** provider 唯一 id；Registry 用它展示来源和按 provider 卸载。 */
  readonly id = 'builtin'
  /** provider 类型，供 UI 区分内置、插件或其他来源。 */
  readonly kind: ToolProvider['kind'] = 'builtin'
  /** 展示给设置页/诊断页的名称。 */
  readonly label = 'Built-in tools'

  public constructor(private readonly providerScriptRegistry: ProviderScriptRegistryPort) {}

  /** 生成所有内置工具注册记录，并在这里套用类别覆盖规则。 */
  public listTools(): ToolRegistration[] {
    const registrations: ToolRegistration[] = []

    // 按类别遍历工具集合，逐个转成 Registry 能理解的 { name, tool, categoryId }。
    for (const { categoryId, tools } of AllToolCollections) {
      const runtimeTools: Record<string, ToolRegistration['tool']> =
        categoryId === 'web' ? createWebTools(this.providerScriptRegistry) : tools
      for (const [name, tool] of Object.entries(runtimeTools)) {
        registrations.push({
          name,
          tool,
          categoryId: resolveToolCategoryId(name, categoryId),
        })
      }
    }

    return registrations
  }
}

export { BuiltinProvider }
