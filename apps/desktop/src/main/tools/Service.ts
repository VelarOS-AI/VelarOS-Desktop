import { Log } from '@velaros-ai/core'

import type { DesktopToolOverview } from '@velaros/ipc'

import { describeDesktopToolResidency } from '../agent/DesktopToolResidency'
import type { ConfigService } from '../config/Service'

import { McpServerManager } from './mcp/McpServerManager'
import type { ToolBootstrap } from './ToolBootstrap'
import { ToolCategoryToolNames } from './ToolCollections'
import type { ToolRegistry } from './ToolRegistry'

class ToolService {
  private readonly log = Log.tag('ToolService')
  /** 外部 MCP 工具服务器接入通道（数据根 config 驱动；失败降级不 brick）。 */
  private readonly mcpServerManager: McpServerManager

  constructor(
    private readonly toolBootstrap: ToolBootstrap,
    private readonly toolRegistry: ToolRegistry,
    private readonly configService: ConfigService
  ) {
    this.mcpServerManager = new McpServerManager(
      this.toolRegistry,
      () => this.configService.systemConfig.mcpServers
    )
  }

  public warmup(): void {
    this.toolBootstrap.registerDefaults()
    // MCP 连接是进程外异步的：fire-and-forget，失败逐个降级，绝不阻塞工具预热。
    void this.mcpServerManager.start().catch((error) => {
      this.log.warn('mcp servers start failed', { error })
    })
  }

  /** 应用退出时关闭 MCP 连接并卸载其工具。 */
  public async disposeAsync(): Promise<void> {
    await this.mcpServerManager.stop()
  }

  /** 供 ToolIpc 调用的纯业务方法 */
  public getOverview(): DesktopToolOverview {
    const systemConfig = this.configService.systemConfig
    const disabledToolNames = systemConfig.disabledToolNames
    const knownCategories = new Set(Object.keys(ToolCategoryToolNames))
    const categories = this.toolRegistry.getOverviewWithDisabledTools(disabledToolNames)
    const enabledCategories = categories
      .filter(
        (entry) =>
          knownCategories.has(entry.category.id) && entry.tools.some((tool) => tool.systemEnabled)
      )
      .map((entry) => entry.category.id)
    const overview: DesktopToolOverview = {
      enabledCategories,
      disabledToolNames: [...disabledToolNames],
      providers: this.toolRegistry.providerDescriptors,
      categories,
      totalTools: categories.reduce((count, entry) => count + entry.tools.length, 0),
      // 常驻名单一半在 shared 常量、一半在各能力包的空间配方；设置页不该两头各猜一份。
      residencyByToolName: describeDesktopToolResidency(this.toolRegistry.agentModSurface),
    }

    this.log.debug('tool overview requested', {
      categories: categories.length,
      totalTools: overview.totalTools,
    })

    return overview
  }
}

export { ToolService }
