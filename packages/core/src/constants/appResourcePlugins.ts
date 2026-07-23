import { isString } from '../typeGuards.js'
import type { AppResourcePluginId } from '../types/appResourcePlugin'

/** 内置可选资源插件全集（插件市场目录）。 */
export const AppResourcePluginIdList = [
  'codegraph',
  'markitdown',
  'cloakbrowser',
  'computeruse',
  'whisper',
  'web-agent-bridge',
  'airjelly-injector',
] as const

const APP_RESOURCE_PLUGIN_ID_SET = new Set<string>(AppResourcePluginIdList)

export function isAppResourcePluginId(value: unknown): value is AppResourcePluginId {
  return isString(value) && APP_RESOURCE_PLUGIN_ID_SET.has(value)
}
