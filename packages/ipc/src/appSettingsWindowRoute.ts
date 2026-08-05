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
  // 「扩展」聚合页：一切「我装的东西」（资源插件 / CLI 连接器 / Mods / 技能）按来源分组的单一入口，
  // 也是 mod 设置声明没给领域提示（或给了闭集外的值）时的落点。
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

/**
 * 已并入「扩展」聚合页的旧 tab —— **路由仍然认，落点重定向**。
 *
 * 「装了什么 / 开着没」此前裂成插件 / CLI / Mods / 技能四个 tab，用户问「我怎么关掉 X」有四个
 * 不同答案，且得先知道 X 属于哪一类。展示层收成一页之后，这三个 id 不再有自己的 tab，但
 * **不能从闭集里删掉**：深链（新手引导、桌宠产品手册、hook 的 `navigate --tab`）与用户书签里
 * 存着它们，删掉的表现是"命令说成功、界面没动"——正是本闭集当初住进 IPC 契约要防的那件事。
 *
 * Mods 注册表不在此列：它是开发者高级视图（debugOnly），聚合页只展示装了哪些 mod。
 */
export const SettingsTabRouteRedirects = {
  plugins: 'extensions',
  connectors: 'extensions',
  skills: 'extensions',
} as const satisfies Partial<Record<SettingsTabRouteId, SettingsTabRouteId>>

export type RedirectedSettingsTabRouteId = keyof typeof SettingsTabRouteRedirects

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

/** 把旧 tab 折到它现在的落点；其余 id 原样返回。渲染层与主进程判深链都走这一条。 */
export function resolveSettingsTabRoute(value: SettingsTabRouteId): SettingsTabRouteId {
  return (SettingsTabRouteRedirects as Partial<Record<string, SettingsTabRouteId>>)[value] ?? value
}

export function isRedirectedSettingsTabRoute(
  value: SettingsTabRouteId
): value is RedirectedSettingsTabRouteId {
  return value in SettingsTabRouteRedirects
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
