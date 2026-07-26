import { isString } from '@velaros-ai/core'

import type { AppResourcePluginId } from '@velaros/ipc'

/** Desktop 持有的可选资源插件目录。 */
export const AppResourcePluginIdList = [
  'codegraph',
  'markitdown',
  'cloakbrowser',
  'computeruse',
  'whisper',
  'web-agent-bridge',
  'airjelly-injector',
] as const satisfies readonly AppResourcePluginId[]

const AppResourcePluginIdSet = new Set<string>(AppResourcePluginIdList)

export function isAppResourcePluginId(value: unknown): value is AppResourcePluginId {
  return isString(value) && AppResourcePluginIdSet.has(value)
}
