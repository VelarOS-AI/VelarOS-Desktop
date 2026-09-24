import { join, resolve } from 'node:path'
import { codeGraphBinaryResolver } from '@mods/project/main/code/codegraph/CodeGraphBinaryResolver'

import type { AppResourcePluginId } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import type { CloudAccountServiceApi } from '../../application/services/CloudAccountService'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import { typedIpc } from '../../adapters/ipc'
import { AppResourcePluginInstaller } from '../../infrastructure/resources/AppResourcePluginInstaller'
import { AppResourcePluginService } from '../../infrastructure/resources/AppResourcePluginService'
import { type InstalledAppResourceRuntime } from '../../domain/types/ResourcesTypes'
import {
  chatGptPluginResolver,
  claudeAgentPluginResolver,
  codexAgentPluginResolver,
  lanceDbPluginResolver,
} from './SharedResources'
import { whisperRuntimeResolver } from './SharedResources'
import { appResourceRuntime, computerHelperLocator, markItDownLocator } from './SharedResources'
import { storagePathService } from './SharedResources'

/** 定位器使用前恢复资源根与当前启停状态。 */
export function initializeAppResources(config: ConfigServiceApi): void {
  const packagedRoot = (
    process as NodeJS.Process & { resourcesPath?: string }
  ).resourcesPath?.trim()
  appResourceRuntime.registerExtraResourceRoots([
    storagePathService.getVelarOSSharedResourcesDir(),
    ...(packagedRoot ? [packagedRoot, join(packagedRoot, 'app.asar.unpacked')] : []),
    resolve(process.cwd(), 'build', 'electron', 'resources'),
  ])
  appResourceRuntime.setDisabledPlugins(config.getDisabledAppResourcePlugins())
}

/** 连接资源目录、安装器、账号下载端口与配置持久化。 */
export function assembleAppResources(config: ConfigServiceApi, account: CloudAccountServiceApi) {
  const appResourcePluginInstaller = new AppResourcePluginInstaller({
    installRoot: () => storagePathService.getVelarOSSharedResourcesDir(),
    artifactBase: () => account.getPluginArtifactBaseUrl(),
    fetchImpl: (input, init) => account.fetchPluginResource(input, init),
    platform: process.platform,
    arch: process.arch,
  })
  const readers: Record<AppResourcePluginId, () => Nullable<InstalledAppResourceRuntime>> = {
    codegraph: () => codeGraphBinaryResolver.resolveIgnoringDisabled(),
    markitdown: () => markItDownLocator.resolveIgnoringDisabled(),
    computeruse: () => {
      const spec = computerHelperLocator.resolveIgnoringDisabled()
      return spec
        ? { packageRoot: spec.packageRoot, command: spec.pythonCommand, version: spec.version }
        : null
    },
    whisper: () => whisperRuntimeResolver.resolveIgnoringDisabled(),
    lancedb: () => lanceDbPluginResolver.resolveIgnoringDisabled(),
    'claude-agent': () => claudeAgentPluginResolver.resolveIgnoringDisabled(),
    'codex-agent': () => codexAgentPluginResolver.resolveIgnoringDisabled(),
    chatgpt: () => {
      const spec = chatGptPluginResolver.resolveIgnoringDisabled()
      return spec
        ? { packageRoot: spec.packageRoot, moduleEntry: spec.extensionRoot, version: spec.version }
        : null
    },
  }
  const appResourcePluginService = new AppResourcePluginService({
    runtime: appResourceRuntime,
    readInstalledRuntime: (id) => readers[id](),
    userInstallRoot: () => storagePathService.getVelarOSSharedResourcesDir(),
    installState: (id) => appResourcePluginInstaller.installState(id),
    persistPluginEnabled: (id, enabled) => config.setAppResourcePluginEnabled(id, enabled),
    synchronizePluginRuntime: (id) => appResourcePluginInstaller.synchronizeRuntime(id),
    broadcastCatalogChanged: (catalog) =>
      typedIpc.renderer.broadcast(IpcChannel.System_AppResourcePluginsChanged, catalog),
  })
  return { appResourcePluginInstaller, appResourcePluginService }
}
