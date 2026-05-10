import type { ToolProvider } from './providers/ToolProvider'
import type { ToolRegistry } from './ToolRegistry'

/**
 * 工具启动器。
 *
 * 主进程 ready 后调用 registerDefaults()，把内置/插件工具 provider 注册进
 * ToolRegistry。这个类只做一次性注册保护，不承担工具过滤或执行逻辑。
 */
class ToolBootstrap {
  /** 防止 warmup 重复注册同一批 provider。 */
  private isRegistered = false

  constructor(
    /** 全局工具注册表。 */
    private readonly toolRegistry: ToolRegistry,
    /** 需要注册的工具来源。 */
    private readonly toolProviders: ToolProvider[]
  ) {}

  /** 注册默认工具 provider；幂等，多次调用只会第一次生效。 */
  registerDefaults(): void {
    if (this.isRegistered) return

    // provider 自己决定暴露哪些工具，Registry 负责建立索引和显式覆盖处理。
    this.toolProviders.forEach((provider) => {
      this.toolRegistry.registerProvider(provider)
    })
    this.isRegistered = true
    Log.tag('ToolBootstrap').debug('registered tools', this.toolRegistry.names)
  }
}

export { ToolBootstrap }
