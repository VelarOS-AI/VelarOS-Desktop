import type { AppResourcePluginCatalog, AppResourcePluginRecord } from '@velaros-ai/core/types'

/** 市场展示服务端/应用约定的受支持插件全集，不把未安装项当成不存在。 */
export function getMarketplacePluginRecords(
  catalog: AppResourcePluginCatalog | null
): AppResourcePluginRecord[] {
  return catalog?.plugins ?? []
}
