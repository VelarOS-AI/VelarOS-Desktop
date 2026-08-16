// 远程能力节点的工具来源（Desktop 装配面）：把已连上的每台远程主机的工具面包成一个
// ToolProvider，交 ToolRegistry.registerProvider 纳管。
//
// 工具集合随连接生灭而变，所以这里持可变快照：连上/清单变更后 `setTools` 再整体重注册一次
// （Registry 按 provider id 先卸旧再注册新），断开则清空。**这是远程能力必须走 provider 而不是
// kernel 模块的原因**——`KernelModuleHost.registerModule` 在 start() 之后会抛，而远程主机总是
// 开机之后才连上的。

import type { ToolCategoryId } from '@velaros-ai/agent/protocol'

import type { ToolProvider, ToolRegistration } from '../tools/Provider'
import { isKnownToolCategoryId, setRemoteHostToolCatalog } from '../tools/ToolCollections'
import type { VelaTool } from '../tools/ToolTypes'

interface RemoteHostToolEntry {
  readonly name: string
  readonly tool: VelaTool
  readonly categoryId: ToolCategoryId
}

export class RemoteHostToolProvider implements ToolProvider {
  public readonly id = 'remote-hosts'
  public readonly kind = 'remote-host' as const
  public readonly label = '远程能力节点'
  public readonly override = true

  private entries: readonly RemoteHostToolEntry[] = []

  /** 整批替换。入参已是投影结果，本方法只做类别收窄。 */
  public setTools(entries: readonly RemoteHostToolEntry[]): void {
    // 类别写错一个字母就该整条落空，而不是静默变成没人认识的类别、于是所有按类别把门的
    // 判定（空间隔离 / 会话授权 / 设置页分组）对它全部失灵。
    this.entries = entries.filter((entry) => isKnownToolCategoryId(entry.categoryId))
    setRemoteHostToolCatalog(this.entries.map((entry) => entry.name))
  }

  public get size(): number {
    return this.entries.length
  }

  public listTools(): Iterable<ToolRegistration> {
    return this.entries.map((entry) => ({
      name: entry.name,
      tool: entry.tool,
      categoryId: entry.categoryId,
    }))
  }
}
