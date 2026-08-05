import { isString } from '@velaros-ai/core'

import type { AppResourcePluginId, BundledAppResourcePluginId } from '@velaros/ipc'

/**
 * 资源插件 id **闭集**（蓝图 §8.4 的开放化排在 M2c）。
 *
 * 描述符 / 目录 / 文案映射对这批保持穷举（`Record<AppResourcePluginId, …>`），因此每个 id 都
 * 逐一可解析。新增随包插件 = 在这里加一行 + 补 descriptor + 接 resolver，三处缺一编译红；
 * 这正是「类型开放、机制闭合」那个中间态换不来的东西。
 */
export const BundledAppResourcePluginIdList = [
  'codegraph',
  'markitdown',
  'cloakbrowser',
  'computeruse',
  'whisper',
  'web-agent-bridge',
  'airjelly-injector',
] as const satisfies readonly BundledAppResourcePluginId[]

const BundledAppResourcePluginIdSet = new Set<string>(BundledAppResourcePluginIdList)

/**
 * 是否合法资源插件 id（**闭集成员判定**，IPC 校验与配置归一化的门）。
 *
 * 此前这道门只判形态（`/^[a-z0-9][a-z0-9_-]*$/`）不判成员，配套「开放注册表」那个说法。
 * 但目录里只有闭集这几条 descriptor：形态合法却没有 descriptor 的 id 过了门也只会在
 * `PluginDescriptors[id]` 拿到 undefined 后炸掉——放进来的不是新插件，是一个必然失败的调用。
 * 收回成员判定即 fail-closed。
 */
export function isAppResourcePluginId(value: unknown): value is AppResourcePluginId {
  return isString(value) && BundledAppResourcePluginIdSet.has(value)
}

/** 与 {@link isAppResourcePluginId} 同义的别名（闭集恢复后两者是同一件事）。 */
export const isBundledAppResourcePluginId: (
  value: unknown
) => value is BundledAppResourcePluginId = isAppResourcePluginId
