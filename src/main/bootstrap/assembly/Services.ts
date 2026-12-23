import { join } from 'node:path'

import { AppError } from '@velaros-ai/velaros/core/error'
import type {
  ModelProviderCollectionApi,
  ProviderScriptRegistryPort,
} from '@velaros-ai/velaros/model'

import { userFacingError } from '@shared/UserFacingError'

import { createConfigNormalizer } from '../../application/services/ConfigNormalizer'
import { createConfigService } from '../../application/services/ConfigService'
import { createConfigStore } from '../../application/state/ConfigStore'

import { storagePathService } from './SharedResources'

/** 模型设置入口与存储使用同一个配置路径。 */
export function getSettingsFilePath(): string {
  return join(storagePathService.getConfigDir(), 'settings.json')
}

/** 配置组装只注入模型目录、宿主环境和文件位置。 */
export function assembleConfiguration(
  providers: ModelProviderCollectionApi,
  scripts: Pick<ProviderScriptRegistryPort, 'supportsProvider'>,
  variables: Readonly<Record<string, string | undefined>>
) {
  const filePath = getSettingsFilePath()
  try {
    const configStore = createConfigStore({
      filePath,
      normalizer: createConfigNormalizer(providers, variables),
    })
    return createConfigService(configStore, providers, {
      isProviderScriptAvailable: (provider) => scripts.supportsProvider(provider),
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
