import { AppResourcePluginIdList } from './constants/appResourcePlugins'
import type { AppResourcePluginId } from './types/appResourcePlugin'

/**
 * 应用托管资源插件的进程级运行时注册表。
 *
 * 作为「额外扫描根 + 用户停用集」的唯一收口点：bootstrap 在启动时注册
 * 用户安装目录（userData/resources）并灌入持久化的停用集，各资源 resolver
 * 在每次 resolve() 时消费这里的状态，因此安装/停用即时生效且消费方零改动。
 */
class AppResourceRuntimeRegistry {
  private readonly extraRoots: string[] = []
  private userDisabled: ReadonlySet<AppResourcePluginId> = new Set()

  /** 注册额外的资源扫描根（幂等，保持注册顺序，优先于内置默认根）。 */
  public registerExtraResourceRoots(roots: readonly string[]): void {
    for (const root of roots) {
      const trimmed = root.trim()
      if (!trimmed || this.extraRoots.includes(trimmed)) continue
      this.extraRoots.push(trimmed)
    }
  }

  public extraResourceRoots(): string[] {
    return [...this.extraRoots]
  }

  /** 整体覆盖用户停用集（来源：持久化配置 + 设置页开关）。 */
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
