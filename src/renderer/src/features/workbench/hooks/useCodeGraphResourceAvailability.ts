import type { AppResourcePluginCatalog } from '@velaros/core/types'

import {
  getAvailableAppResourcePluginIds,
  useAvailableAppResourcePluginIds,
} from '@hooks/app/useAppResourcePluginAvailability'

export function isCodeGraphResourceAvailable(catalog: AppResourcePluginCatalog): boolean {
  return getAvailableAppResourcePluginIds(catalog).has('codegraph')
}

/** 未确认物理安装前一律按不存在处理，并跟随插件目录变更实时开启。 */
export function useCodeGraphResourceAvailability(): boolean {
  return useAvailableAppResourcePluginIds().has('codegraph')
}
