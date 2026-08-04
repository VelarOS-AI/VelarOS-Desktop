import type { AppResourcePluginId } from '@velaros/ipc'

import { BundledAppResourcePluginIdList } from '@shared/constants/appResourcePlugins'

/** Desktop 进程内的可选产品资源包注册表。 */
class AppResourceRuntimeRegistry {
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
    return BundledAppResourcePluginIdList.filter((id) => this.userDisabled.has(id))
  }
}

export const appResourceRuntime = new AppResourceRuntimeRegistry()
