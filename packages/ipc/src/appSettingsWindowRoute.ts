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
  // 「偏好」与「系统」分家：前者是用户想怎么用（语言 / 主色 / 编辑器 / 长期规则），
  // 后者是这台机器怎么跑（浏览器承载 / 常用目录 / 高级运行时 / Git）。
  // 混在一格里读不出区别——一屏之内既有「界面语言」又有「工作区沙箱」。
  'preferences',
  'system',
  'permissions',
  'model',
  'memory',
  'skills',
  'agents',
  'plugins',
  // CLI 连接器由 velaros.cli-connectors Mod 独占贡献；Mod 停用时这一格随贡献一起消失。
  'connectors',
  // 「扩展」是通用 Mod 设置声明没给领域提示（或给了闭集外的值）时的落点，不承载 CLI 专属能力。
  'extensions',
  'tools',
  // mod 注册表按蓝图 §3.5 走开发者视图：普通设置页不给用户强加 mod 心智。
  'mods',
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

/**
 * 已并入「扩展」聚合页的旧 tab —— **路由仍然认，落点重定向**。
 *
 * Mods / 技能等管理入口此前各占一格，展示层收成聚合页后不再有自己的 tab，但
 * **不能从闭集里删掉**：深链（新手引导、历史控制面、hook 的 `navigate --tab`）与用户书签里
 * 存着它们，删掉的表现是"命令说成功、界面没动"——正是本闭集当初住进 IPC 契约要防的那件事。
 * 资源插件与 CLI 是例外：前者包含下载安装、校验、启停与平台运行态；后者由 CLI Connectors
 * Mod 独占贡献并随其启停，二者都保留独立 tab，避免生命周期重新混回通用「扩展」。
 *
 * `mods` 也在此列，但理由不同：它不是「并进聚合页」，而是**整体搬出了设置页**——注册表答的是
 * 「我装了什么、开着没、带来了什么」，与设置页答的「这个功能怎么调」是两件事，现在住
 * 左下角账户菜单里的独立页面（`/mods`）。路由 id 不能删（深链 / 书签 / 历史控制面 /
 * hook 的 `navigate --tab mods` 都存着它），删掉的表现正是本闭集当初住进 IPC 契约要防的那件事：
 * 命令说成功、界面没动。落点给「扩展」聚合页——它本来就列已装 mod，且有去 Mods 页的入口，
 * 不会把用户丢在空白页上。
 *
 * headless / AI 那条路走得更准：`navigate --page settings --tab mods` 在主进程被改写成
 * `--page mods`（见 `VelarHookCommandGateway`），直接落到新页面。
 */
export const SettingsTabRouteRedirects = {
  skills: 'extensions',
  // 技能与自定义 Agent 并入 mod 规范后，两个独立面板一并退役（§13 判决）：它们是 mod 的
  // 两根既有贡献轴，不再是独立扩展类别。`agents` 与 `skills` 同理落「扩展」聚合页——
  // 路由 id 照旧不能删，深链（tour / 历史控制面 / hook 的 `navigate --tab agents`）存着它。
  agents: 'extensions',
  mods: 'extensions',
} as const satisfies Partial<Record<SettingsTabRouteId, SettingsTabRouteId>>

export type RedirectedSettingsTabRouteId = keyof typeof SettingsTabRouteRedirects

const debugOnlySettingsTabRouteIdSet: ReadonlySet<string> = new Set(DebugOnlySettingsTabRouteIds)

export function isSettingsTabRouteId(value: unknown): value is SettingsTabRouteId {
  return typeof value === 'string' && (SettingsTabRouteIds as readonly string[]).includes(value)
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

export function buildMainSettingsWindowRoute(request: AppOpenSettingsWindowRequest = {}): string {
  const params = new URLSearchParams()

  appendSearchParam(params, 'tab', request.tab)
  appendSearchParam(params, 'focus', request.focus)
  appendSearchParam(params, 'request', request.request)

  const search = params.toString()
  return search ? `/settings?${search}` : '/settings'
}
