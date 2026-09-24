import { isBlank, isPresent, optionalWhen } from '@velaros-ai/core'

import type {
  AppResourcePluginCatalog,
  AppResourcePluginId,
  AppResourcePluginInstallState,
  AppResourcePluginRecord,
} from '@velaros/ipc'
import { AppResourcePluginIdList } from '@shared/constants/appResourcePlugins'

import type { InstalledAppResourceRuntime } from '../../domain/types/ResourcesTypes'
import type { AppResourceRuntimeRegistryApi } from './AppResourceRuntimeRegistry'
import {
  describeCapabilities,
  describeResourceRuntime,
  detectInstallSource,
  PluginDescriptors,
} from '../../domain/rules/ResourcesRules'

/** 资源目录依赖由启动层连接到定位器、配置、安装器和窗口广播。 */
export interface AppResourcePluginServiceOptions {
  readInstalledRuntime(id: AppResourcePluginId): Nullable<InstalledAppResourceRuntime>
  runtime: Pick<AppResourceRuntimeRegistryApi, 'disabledPlugins' | 'setDisabledPlugins'>
  installState(id: AppResourcePluginId): Nullable<AppResourcePluginInstallState>
  userInstallRoot(): string
  persistPluginEnabled(id: AppResourcePluginId, enabled: boolean): readonly AppResourcePluginId[]
  synchronizePluginRuntime(id: AppResourcePluginId): Promise<void>
  broadcastCatalogChanged(catalog: AppResourcePluginCatalog): void
  now?: () => number
}

/** 合并物理安装、当前启停和安装进度；所有产品入口共用这一份状态。 */
export interface AppResourcePluginServiceApi {
  setEnabled(id: AppResourcePluginId, enabled: boolean): AppResourcePluginCatalog
  listCatalog(): AppResourcePluginCatalog
}

export class AppResourcePluginService implements AppResourcePluginServiceApi {
  constructor(private readonly options: AppResourcePluginServiceOptions) {}

  public setEnabled(id: AppResourcePluginId, enabled: boolean): AppResourcePluginCatalog {
    const disabled = this.options.persistPluginEnabled(id, enabled)
    this.options.runtime.setDisabledPlugins(disabled)
    void this.options.synchronizePluginRuntime(id)
    const catalog = this.listCatalog()
    this.options.broadcastCatalogChanged(catalog)
    return catalog
  }

  public listCatalog(): AppResourcePluginCatalog {
    const disabled = new Set(this.options.runtime.disabledPlugins())
    const root = this.options.userInstallRoot()
    return {
      generatedAt: (this.options.now ?? Date.now)(),
      plugins: AppResourcePluginIdList.map((id) => this.describePlugin(id, disabled, root)),
    }
  }

  private describePlugin(
    id: AppResourcePluginId,
    disabled: ReadonlySet<AppResourcePluginId>,
    root: string
  ): AppResourcePluginRecord {
    const spec = this.options.readInstalledRuntime(id)
    const descriptor = PluginDescriptors[id]
    const installed = isPresent(spec)
    const enabled = installed && !disabled.has(id)
    const fallbackAvailable = isPresent(descriptor.fallbackCapability)
    const record: AppResourcePluginRecord = {
      id,
      category: descriptor.category,
      status: installed
        ? enabled
          ? 'available'
          : 'disabled'
        : fallbackAvailable
          ? 'fallback'
          : 'missing',
      installed,
      enabled,
      installSource: installed ? detectInstallSource(spec.packageRoot, root) : 'not-installed',
      canInstall: !installed,
      fallbackAvailable,
      publisher: descriptor.publisher,
      upstreamUrl: optionalWhen(!isBlank(descriptor.upstreamUrl), descriptor.upstreamUrl),
      capabilities: describeCapabilities(descriptor, { installed, enabled }),
      systemPermissions: enabled ? [...(descriptor.systemPermissions ?? [])] : [],
    }
    if (fallbackAvailable && descriptor.fallbackReason)
      record.fallbackReason = descriptor.fallbackReason
    if (!installed) record.missingReason = descriptor.missingReason
    if (installed) record.runtime = describeResourceRuntime(spec)
    const install = this.options.installState(id)
    if (install) record.install = install
    return record
  }
}
