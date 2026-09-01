import type { ToolProvider, ToolRegistration } from '../../../main/tools/Provider'

import { ComputerUseTools } from './tools/ComputerUse.tool'

/** Computer Use 插件启用时注册整组工具；停用时由 ToolRegistry 按 provider id 原子卸载。 */
export class ComputerUsePluginToolProvider implements ToolProvider {
  public readonly id = 'app-resource-plugin:computeruse'
  public readonly kind: ToolProvider['kind'] = 'plugin'
  public readonly label = 'Computer Use'

  public listTools(): ToolRegistration[] {
    return Object.entries(ComputerUseTools).map(([name, tool]) => ({
      name,
      tool,
      categoryId: 'computer-control',
    }))
  }
}
