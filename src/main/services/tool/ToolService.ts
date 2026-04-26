import { ipcMain } from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import { Result } from '@shared/result'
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

  registerHandlers(): void {
    ipcMain.handle(IpcChannel.Tool_GetOverview, () =>
      Result.wrap(async (): Promise<ToolOverview> => {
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
      })
    )
  }
}

export { ToolService }
