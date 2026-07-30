import type { VelaTool } from '@velaros-ai/agent'
import type { ToolCategoryId } from '@velaros-ai/core/types'

import type { ToolProvider, ToolRegistration } from './Provider'
import { resolveToolCategoryId } from './ToolCollections'

/** mod 贡献工具的兜底类别：manifest 未声明类别时按通用工具归类。 */
const ModToolFallbackCategoryId: ToolCategoryId = 'general'

/**
 * Agent mod 贡献工具的 provider。
 *
 * 内容随 mod 装载/停用变化，因此工具集合可变：装配层每次投影后 `setTools` 再
 * `registerProvider` 一次即可（Registry 按 provider id 先卸旧再注册新）。
 */
class ModToolProvider implements ToolProvider {
  public readonly id = 'agent-mods'
  public readonly kind: ToolProvider['kind'] = 'plugin'
  public readonly label = 'Agent mods'
  public readonly override = true

  private tools: Readonly<Record<string, VelaTool<any, any>>> = {}

  public setTools(tools: Readonly<Record<string, VelaTool<any, any>>>): void {
    this.tools = tools
  }

  public get size(): number {
    return Object.keys(this.tools).length
  }

  public listTools(): ToolRegistration[] {
    return Object.entries(this.tools).map(([name, tool]) => ({
      name,
      tool,
      categoryId: resolveToolCategoryId(name, ModToolFallbackCategoryId),
    }))
  }
}

export { ModToolFallbackCategoryId, ModToolProvider }
