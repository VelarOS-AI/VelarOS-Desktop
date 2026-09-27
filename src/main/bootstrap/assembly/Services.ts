import os from 'node:os'
import { join } from 'node:path'

import { app } from 'electron'

import { toNullable } from '@velaros-ai/core'
import type { ModelProviderCollectionApi, ProviderScriptRegistryPort } from '@velaros-ai/model'

import type { CloudAccountServiceApi } from '../../application/services/CloudAccountService'
import { createConfigNormalizer } from '../../application/services/ConfigNormalizer'
import { createConfigService } from '../../application/services/ConfigService'
import { FeedbackLogReader } from '../../application/services/FeedbackLogReader'
import { FeedbackService } from '../../application/services/FeedbackService'
import { createConfigStore } from '../../application/state/ConfigStore'

import { dataRootSchemaGuard, storagePathService } from './SharedResources'

/** 配置组装只注入模型目录、宿主环境和文件位置。 */
export function assembleConfiguration(
  providers: ModelProviderCollectionApi,
  scripts: Pick<ProviderScriptRegistryPort, 'supportsProvider'>,
  variables: Readonly<Record<string, string | undefined>>
) {
  const configStore = createConfigStore({
    filePath: join(storagePathService.getConfigDir(), 'settings.json'),
    normalizer: createConfigNormalizer(providers, variables),
    isWritable: () => dataRootSchemaGuard.isWritable(),
  })
  const configService = createConfigService(configStore, providers, {
    isProviderScriptAvailable: (provider) => scripts.supportsProvider(provider),
  })
  return { configStore, configService }
}

/** 反馈业务只接收本机日志来源、环境快照与账号上传端口。 */
export function assembleFeedback(account: CloudAccountServiceApi) {
  const logs = new FeedbackLogReader(storagePathService.getLogsDir())
  return new FeedbackService({
    environment: {
      appVersion: app.getVersion() || 'development',
      platform: process.platform,
      architecture: process.arch,
      osType: os.type(),
      osRelease: os.release(),
      runtime: {
        electron: toNullable(process.versions.electron),
        chrome: toNullable(process.versions.chrome),
        node: process.versions.node,
      },
    },
    readLogs: () => logs.readRecent(),
    upload: (submission) => account.submitFeedback(submission),
  })
}
