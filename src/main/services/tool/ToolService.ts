import type { ToolOverview } from '@shared/types'
import { AllToolCategories } from '../../tools/ToolCatalog'
import type { ToolBootstrap } from '../../tools/ToolBootstrap'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import type { ConfigService } from '../config/ConfigService'

class ToolService {
  private readonly log = Log.tag('ToolService')

  constructor(
    private readonly toolBootstrap: ToolBootstrap,
    private readonly toolRegistry: ToolRegistry,
    private readonly configService: ConfigService
  ) {}

  warmup(): void {
    this.toolBootstrap.registerDefaults()
  }

  /** @deprecated 请使用 ToolIpcAdapter.register()，本方法仅保留向后兼容 */
  registerHandlers(): void {
    // no-op：IPC 注册已迁移到 ToolIpcAdapter
  }

  /** 供 ToolIpcAdapter 调用的纯业务方法 */
  getOverview(): ToolOverview {
    const systemConfig = this.configService.getSystemConfig()
    const disabledToolNames = systemConfig.disabledToolNames
    const categories = this.toolRegistry.getOverviewWithDisabledTools(disabledToolNames)
    const enabledCategories = categories
      .filter(
        (entry) =>
          AllToolCategories.includes(entry.category.id) &&
          entry.tools.some((tool) => tool.systemEnabled)
      )
      .map((entry) => entry.category.id)
    const overview: ToolOverview = {
      enabledCategories,
      disabledToolNames: [...disabledToolNames],
      providers: this.toolRegistry.providerDescriptors,
      categories,
      totalTools: categories.reduce((count, entry) => count + entry.tools.length, 0),
    }

    this.log.debug('tool overview requested', {
      categories: categories.length,
      totalTools: overview.totalTools,
    })

    return overview
  }
}

export { ToolService }
