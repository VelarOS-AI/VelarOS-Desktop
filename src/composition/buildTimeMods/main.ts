import type { DesktopBundledModCatalogEntry } from '../../mods/catalog'
import type { DesktopModMainContribution } from '../../mods/mainRegistry'

/**
 * 正式 Desktop 的空实现。个人构建可通过 VELAROS_DESKTOP_MOD_COMPOSITION 在打包期替换本模块；
 * 宿主只消费同形 Mod contribution，不感知任何私有领域名称或仓库。
 */
export const DesktopBuildTimeBundledModCatalogEntries = Object.freeze(
  [] as readonly DesktopBundledModCatalogEntry[]
)

export const DesktopBuildTimeMainContributions = Object.freeze(
  [] as readonly DesktopModMainContribution[]
)
