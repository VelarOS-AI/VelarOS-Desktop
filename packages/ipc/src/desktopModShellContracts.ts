/**
 * mod 壳 UI 贡献 DSL —— **产品壳自有契约**（蓝图 §十 10.3 / 10.4 的实施形状）。
 *
 * 边界（为什么这份文件住 `@velaros/ipc` 而不是 kernel / agent 协议包）：与
 * `desktopModSettingsContracts` 同一条理由——mod 在 `velaros.mod.json` 的 **`ui` 节**下声明
 * `ui.dock` / `ui.actions` / `ui.sidePanels`；`ui` 节对 Kernel 与 Agent 主干**不透明**
 * （§8.3「各 owner 只读各节」），它们只做分节信封校验，绝不解释 payload。
 * 「按钮长什么样、点了做什么」是壳的产品语义，塞进通用协议就是把 UI 语义灌回内核。
 * 因此 **schema 由壳定义与解析**：zod 解析器住主进程 `main/kernel/ModShellContributions.ts`，
 * 本文件只放解析结果的形状——它跨的是 Desktop 自己的 main↔renderer IPC，不是 mod 生态的通用协议。
 *
 * i18n：v1 的 `label` / `tooltip` / `title` 一律是**字面量**，不是 MessageKey——运行时 locale
 * 合并链按蓝图 §3.8 随 M5 落地。壳侧自有文案仍走编译期 MessageKey。
 */

/** 命令 = 声明式意图闭集（蓝图 10.4）。函数 / 回调永远不进 manifest。 */
export const ModShellCommandKinds = [
  'send-prompt',
  'open-panel',
  'invoke-capability',
  'open-url',
] as const

export type ModShellCommandKind = (typeof ModShellCommandKinds)[number]

export type ModShellCommand =
  | { kind: 'send-prompt'; prompt: string }
  | { kind: 'open-panel'; panelId: string }
  | { kind: 'invoke-capability'; capabilityId: string; input?: Readonly<Record<string, unknown>> }
  | { kind: 'open-url'; url: string }

/**
 * 可见性条件闭集（蓝图 10.3）：**只认已登记的条件键，不是谓词函数**。
 *
 * `space` 的取值是 Desktop 的工作区空间字面量（`system` / `project` / `browser`）；此处刻意
 * 用 `string` 而不引 Desktop 枚举——协议包不依赖应用层闭集，归一发生在壳的解析器里。
 */
export interface ModShellWhenCondition {
  space?: readonly string[]
  stageVisible?: boolean
  stageOpen?: boolean
  hasProjectStage?: boolean
  debugFeatures?: boolean
}

interface ModShellContributionBase {
  /** 该 mod 命名空间内唯一；与 modId 拼成注册表贡献 id（`mod.<modId>.<id>`）。 */
  id: string
  /** 图标 id（bundled 图标注册表词条；不认识的词条回落通用扩展图标）。 */
  iconId?: string
  /** 同轴内排序位；解析期已补默认值（1000，落在 builtin 之后）。 */
  order: number
  when?: ModShellWhenCondition
}

/** 应用头部 Dock 项（**不是**会话内的 SessionStickyDock）。 */
export interface ModShellDockItem extends ModShellContributionBase {
  label: string
  tooltip?: string
  /** 徽标文本（数字 / 短标签）。 */
  badge?: string
  command: ModShellCommand
}

/** 右侧按钮区图标按钮。 */
export interface ModShellActionItem extends ModShellContributionBase {
  tooltip: string
  command: ModShellCommand
}

/** 右侧栏面板的渲染档（蓝图 10.1 三档信任梯）。 */
export const ModShellSidePanelRendererTiers = ['t1', 't2', 't3'] as const

export type ModShellSidePanelRendererTier = (typeof ModShellSidePanelRendererTiers)[number]

/**
 * 渲染档描述符。
 *  - `t1` = 声明式卡片 DSL（壳用 CardKit 词表渲染，mod 零渲染代码）——解析器随 W2 落地，
 *    W1 只把载荷原样带过来；
 *  - `t2` = 沙箱 HTML（复用 `@velaros-ai/html-artifacts` 的 iframe 运行时）；
 *  - `t3` = 原生 React 远程模块（仅 bundled-official / marketplace-signed）。
 */
export type ModShellSidePanelRenderer =
  | { tier: 't1'; card: unknown }
  | { tier: 't2'; html: string }
  | { tier: 't3'; moduleId: string; exportName?: string }

/** 右侧栏选项卡。 */
export interface ModShellSidePanelItem extends ModShellContributionBase {
  title: string
  label?: string
  renderer: ModShellSidePanelRenderer
}

/** 一个 mod 的 `ui.dock` / `ui.actions` / `ui.sidePanels` 解析结果。 */
export interface ModShellContributionDeclaration {
  dock: readonly ModShellDockItem[]
  actions: readonly ModShellActionItem[]
  sidePanels: readonly ModShellSidePanelItem[]
}
