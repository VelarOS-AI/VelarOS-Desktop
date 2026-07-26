import type { AppResourcePluginId } from '@velaros/ipc'

import { AppResourcePluginIdList } from '@shared/constants/appResourcePlugins'

/** Desktop process registry for product-managed optional resource packages. */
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
    return AppResourcePluginIdList.filter((id) => this.userDisabled.has(id))
  }
}

export const appResourceRuntime = new AppResourceRuntimeRegistry()
