import { isString } from '@velaros-ai/core'

import type { AppResourcePluginId, BundledAppResourcePluginId } from '@velaros/ipc'

/**
 * 资源插件 id 的**开放注册表已知子集**（蓝图 §8.4：固定 7 id 闭集 → 开放化）。
 *
 * 描述符 / 目录 / 文案映射对这批保持穷举（`Record<BundledAppResourcePluginId, …>`），
 * 因此旧 7 id 仍逐一可解析；新插件走开放 id（{@link isAppResourcePluginId} 形态门）不必改这里。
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

/** 兼容别名：历史消费者按此名遍历随包已知子集（语义 = 随包已知 id 列表）。 */
export const AppResourcePluginIdList = BundledAppResourcePluginIdList

const BundledAppResourcePluginIdSet = new Set<string>(BundledAppResourcePluginIdList)

/** 是否随包已知子集之一（描述符 / 目录 / 文案映射有条目 → 可解析）。 */
export function isBundledAppResourcePluginId(
  value: unknown
): value is BundledAppResourcePluginId {
  return isString(value) && BundledAppResourcePluginIdSet.has(value)
}

/** 合法 id 形态：小写字母数字起头，含 `-`/`_`。开放注册表对新插件放行的判据。 */
const AppResourcePluginIdPattern = /^[a-z0-9][a-z0-9_-]*$/u

/**
 * 是否合法资源插件 id（**开放**：随包已知子集 ∪ 任何形态合法的新插件 id）。
 *
 * 开放化后此门只判形态不判成员——市场驱动的新插件不必进任何闭集就能过 IPC 校验 / 配置归一化；
 * 旧 7 id 天然满足形态，仍全部可解析。要判「是不是随包已知那批」用 {@link isBundledAppResourcePluginId}。
 */
export function isAppResourcePluginId(value: unknown): value is AppResourcePluginId {
  return isString(value) && AppResourcePluginIdPattern.test(value)
}
