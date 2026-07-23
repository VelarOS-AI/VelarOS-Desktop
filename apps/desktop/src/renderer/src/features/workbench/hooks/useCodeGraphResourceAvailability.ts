import { useAvailableAppResourcePluginIds } from '@hooks/app/useAppResourcePluginAvailability'

/** 未确认物理安装前一律按不存在处理，并跟随插件目录变更实时开启。 */
export function useCodeGraphResourceAvailability(): boolean {
  return useAvailableAppResourcePluginIds().has('codegraph')
}
