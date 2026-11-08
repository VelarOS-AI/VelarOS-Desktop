import { join } from 'node:path'

import type { DesktopBrowserConfig } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'
import type {
  ModelProviderCollectionApi,
  ProviderScriptRegistryPort,
} from '@velaros-ai/velaros/model'

import { userFacingError } from '@shared/UserFacingError'

import { createConfigNormalizer } from '../../application/services/ConfigNormalizer'
import { createConfigService } from '../../application/services/ConfigService'
import { createConfigStore } from '../../application/state/ConfigStore'

import { dataRootSchemaGuard, storagePathService } from './SharedResources'

/** 配置组装只注入模型目录、宿主环境和文件位置。 */
export function assembleConfiguration(
  providers: ModelProviderCollectionApi,
  scripts: Pick<ProviderScriptRegistryPort, 'supportsProvider'>,
  variables: Readonly<Record<string, string | undefined>>,
  onBrowserConfigChanged?: (config: DesktopBrowserConfig) => void
) {
  const filePath = join(storagePathService.getConfigDir(), 'settings.json')
  try {
    const configStore = createConfigStore({
      filePath,
      normalizer: createConfigNormalizer(providers, variables),
      isWritable: () => dataRootSchemaGuard.isWritable(),
    })
    return createConfigService(configStore, providers, {
      isProviderScriptAvailable: (provider) => scripts.supportsProvider(provider),
      onBrowserConfigChanged,
    })
  } catch (error) {
    if (error instanceof AppError && error.context.configPath === filePath) throw error
    throw userFacingError(
      AppError.from(error).code,
      `Unable to load application configuration: ${filePath}`,
      { key: 'errors.config.loadFile', params: { path: filePath } },
      { cause: error, context: { configPath: filePath } }
    )
  }
}
