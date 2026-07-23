import { Log } from '@velaros/core'
import { AllToolCategories } from '@velaros/core/constants/toolCategories'
import type { ToolOverview } from '@velaros/core/types'

import type { ConfigService } from '../config/Service'

import type { ToolBootstrap } from './ToolBootstrap'
import type { ToolRegistry } from './ToolRegistry'

class ToolService {
  private readonly log = Log.tag('ToolService')

  constructor(
    private readonly toolBootstrap: ToolBootstrap,
    private readonly toolRegistry: ToolRegistry,
    private readonly configService: ConfigService
  ) {}

  public warmup(): void {
    this.toolBootstrap.registerDefaults()
  }

  /** 供 ToolIpc 调用的纯业务方法 */
  public getOverview(): ToolOverview {
    const systemConfig = this.configService.systemConfig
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
