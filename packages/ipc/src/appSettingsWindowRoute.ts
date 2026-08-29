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
  'preferences',
  'permissions',
  'model',
  'memory',
  'plugins',
  // CLI 连接器由 velaros.cli-connectors Mod 独占贡献；Mod 停用时这一格随贡献一起消失。
  'connectors',
  // 「扩展」是通用 Mod 设置声明没给领域提示（或给了闭集外的值）时的落点，不承载 CLI 专属能力。
  'extensions',
  'tools',
] as const

export type SettingsTabRouteId = (typeof SettingsTabRouteIds)[number]

/**
 * 只在**调试档**下渲染的 tab。
 *
 * 刻意留空：`tools` 已转正（「AI 能用哪些工具」是用户的正当关切，也是安全关切；工具页的分类名
 * 本来就是面向用户的中文，裸 `ns:tool` 只在展开后出现），`mods` 已整体搬出设置页成为独立页面。
 * 机制保留——将来真需要藏一个 tab 时往这里加一行即可，不必重建可见性通道。
 */
export const DebugOnlySettingsTabRouteIds = [] as const satisfies readonly SettingsTabRouteId[]

const debugOnlySettingsTabRouteIdSet: ReadonlySet<string> = new Set(DebugOnlySettingsTabRouteIds)

export function isSettingsTabRouteId(value: unknown): value is SettingsTabRouteId {
  return typeof value === 'string' && (SettingsTabRouteIds as readonly string[]).includes(value)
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

export function buildMainSettingsWindowRoute(request: AppOpenSettingsWindowRequest = {}): string {
  const params = new URLSearchParams()

  appendSearchParam(params, 'tab', request.tab)
  appendSearchParam(params, 'focus', request.focus)
  appendSearchParam(params, 'request', request.request)

  const search = params.toString()
  return search ? `/settings?${search}` : '/settings'
}
