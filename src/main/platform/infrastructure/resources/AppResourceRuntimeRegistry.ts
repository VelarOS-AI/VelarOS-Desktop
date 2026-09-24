import type { AppResourcePluginId } from '@velaros/ipc'

import { AppResourcePluginIdList } from '@shared/constants/appResourcePlugins'

/** 进程资源目录与启停状态，定位器每次读取当前值。 */
export interface AppResourceRuntimeRegistryApi {
  registerExtraResourceRoots(roots: readonly string[]): void
  extraResourceRoots(): string[]
  setDisabledPlugins(ids: readonly AppResourcePluginId[]): void
  isDisabled(id: AppResourcePluginId): boolean
  disabledPlugins(): AppResourcePluginId[]
}

export class AppResourceRuntimeRegistry implements AppResourceRuntimeRegistryApi {
  private readonly registeredExtraRoots: string[] = []
  private userDisabled: ReadonlySet<AppResourcePluginId> = new Set()

  public registerExtraResourceRoots(roots: readonly string[]): void {
    for (const root of roots) {
      const trimmed = root.trim()
      if (!trimmed || this.registeredExtraRoots.includes(trimmed)) continue
      this.registeredExtraRoots.push(trimmed)
    }
  }

  public extraResourceRoots(): string[] {
    return [...this.registeredExtraRoots]
  }

  public setDisabledPlugins(ids: readonly AppResourcePluginId[]): void {
    this.userDisabled = new Set(ids)
  }

  public isDisabled(id: AppResourcePluginId): boolean {
    return this.userDisabled.has(id)
  }

  public disabledPlugins(): AppResourcePluginId[] {
    return AppResourcePluginIdList.filter((id) => this.userDisabled.has(id))
  }
}
