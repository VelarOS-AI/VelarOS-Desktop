import type { AppOpenSettingsWindowRequest } from './contracts'

/**
 * 设置页 tab 的**路由**闭集（顺序即 tab 显示顺序）。
 *
 * 为什么住在 IPC 契约而不是渲染层：`?tab=` 是深链路由的一部分，主进程也要按它判「这个 tab
 * 存不存在 / 此刻打得开吗」——headless 的 `navigate --page settings --tab x` 此前把 tab 原样
 * 透传，渲染层对不认识/不可见的 tab 静默不切，而命令照回 `navigated:true`。两边各写一份闭集
 * 必然漂移，漂移的表现正是这种"命令说成功、界面没动"。
 *
 * 渲染层只补它独有的文案轴（`settingsRouteContract.ts` 的 label 表按本清单 `satisfies`
 * 咬合，漏一个即编译红）。
 */
export const SettingsTabRouteIds = [
  'system',
  'permissions',
  'model',
  'memory',
  'skills',
  'agents',
  'plugins',
  'connectors',
  // 扩展区：mod 设置声明没给领域提示（或给了闭集外的值）时的落点。
  // 蓝图 §3.5 修订第 2 条「装了才出现」——零贡献时本 tab 不渲染。
  'extensions',
  'tools',
  // mod 注册表按蓝图 §3.5 走开发者视图：普通设置页不给用户强加 mod 心智。
  'mods',
] as const

export type SettingsTabRouteId = (typeof SettingsTabRouteIds)[number]

/**
 * 只在**调试档**下渲染的 tab。
 *
 * 出厂 `system.advancedRuntime.debugFeaturesEnabled = false`，而打开它的开关只在
 * `import.meta.env.DEV` 分支里渲染——所以这两个 tab 在打包版里**没有任何入口可达**。
 * 任何"去设置页某某 tab 开一下"的补救文案都必须先过这道判定，否则给出的是一条死路。
 */
export const DebugOnlySettingsTabRouteIds = [
  'tools',
  'mods',
] as const satisfies readonly SettingsTabRouteId[]

const debugOnlySettingsTabRouteIdSet: ReadonlySet<string> = new Set(DebugOnlySettingsTabRouteIds)

export function isSettingsTabRouteId(value: unknown): value is SettingsTabRouteId {
  return (
    typeof value === 'string' &&
    (SettingsTabRouteIds as readonly string[]).includes(value)
  )
}

export function isDebugOnlySettingsTabRoute(value: SettingsTabRouteId): boolean {
  return debugOnlySettingsTabRouteIdSet.has(value)
}

function appendSearchParam(params: URLSearchParams, key: string, value: unknown): void {
  if (value === undefined || value === null) return

  const text = String(value).trim()
  if (text) {
    params.set(key, text)
  }
}

export function buildMainSettingsWindowRoute(
  request: AppOpenSettingsWindowRequest = {}
): string {
  const params = new URLSearchParams()

  appendSearchParam(params, 'tab', request.tab)
  appendSearchParam(params, 'focus', request.focus)
  appendSearchParam(params, 'request', request.request)

  const search = params.toString()
  return search ? `/settings?${search}` : '/settings'
}
