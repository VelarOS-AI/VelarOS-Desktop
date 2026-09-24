import { join } from 'node:path'
import type { ModelProviderCollectionApi, ProviderScriptRegistryPort } from '@velaros-ai/model'
import {
  dataRootSchemaGuard,
  storagePathService,
  whisperRuntimeResolver,
  shellEnvironment,
} from './SharedResources'
import { createConfigNormalizer } from '../../application/services/ConfigNormalizer'
import { createConfigService } from '../../application/services/ConfigService'
import { createConfigStore } from '../../application/state/ConfigStore'
import os from 'node:os'
import { toNullable } from '@velaros-ai/core'
import { app } from 'electron'
import type { CloudAccountServiceApi } from '../../application/services/CloudAccountService'
import { FeedbackLogReader } from '../../application/services/FeedbackLogReader'
import { FeedbackService } from '../../application/services/FeedbackService'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createLocalShellHost } from '@velaros-ai/velaros/shell/local'
import {
  WhisperTranscriptionService,
  type WhisperTranscriptionServiceApi,
} from '../../application/services/WhisperTranscriptionService'
import { CliService } from '../../application/services/CliService'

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

/** 每次转录借用应用登录环境；Platform 负责原生 argv、超时和进程树回收。 */
export function assembleSpeech(): WhisperTranscriptionServiceApi {
  return new WhisperTranscriptionService({
    resolveRuntime: () => whisperRuntimeResolver.resolve(),
    createTempDir: () => mkdtemp(join(tmpdir(), 'velaros-whisper-')),
    runCli: async (runtime, args, signal) => {
      const host = createLocalShellHost({ cwd: runtime.packageRoot, environment: shellEnvironment })
      try {
        return await host.runCommand(
          'whisper-transcription',
          {
            nativeCommand: { file: runtime.command, args },
            timeoutMs: 180_000,
            maxOutputChars: 512 * 1024,
            background: false,
          },
          false,
          signal
        )
      } finally {
        await host.dispose()
      }
    },
  })
}

/** CLI 共用当前 Platform 的原生参数、解码、超时与进程树回收，应用只持有任务生命周期。 */
export const cliService = new CliService({
  execute: async (request, signal) => {
    const host = createLocalShellHost({
      cwd: request.cwd ?? process.cwd(),
      environment: shellEnvironment,
    })
    try {
      return await host.runCommand(
        request.executable,
        {
          nativeCommand: {
            file: request.executable,
            args: [...(request.args ?? [])],
            env: request.env,
          },
          stdin: request.input,
          timeoutMs:
            Number.isFinite(request.timeoutMs) && request.timeoutMs! > 0
              ? request.timeoutMs
              : 60_000,
          maxOutputChars: 50_000,
          background: false,
        },
        false,
        signal
      )
    } finally {
      await host.dispose()
    }
  },
})
