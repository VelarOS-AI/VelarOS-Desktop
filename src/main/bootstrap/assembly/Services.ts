import { join } from 'node:path'

import type { DesktopBrowserConfig } from '@velaros/ipc'

import type {
  ModelProviderCollectionApi,
  ProviderScriptRegistryPort,
} from '@velaros-ai/velaros/model'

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
  const configStore = createConfigStore({
    filePath: join(storagePathService.getConfigDir(), 'settings.json'),
    normalizer: createConfigNormalizer(providers, variables),
    isWritable: () => dataRootSchemaGuard.isWritable(),
  })
  return createConfigService(configStore, providers, {
    isProviderScriptAvailable: (provider) => scripts.supportsProvider(provider),
    onBrowserConfigChanged,
  })
}
