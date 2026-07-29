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
 *
 * 本文件分两段：**轴**（dock / actions / sidePanels / toolCards，画在哪）与**渲染档**
 * （T1 词表 / T2 沙箱 / T3 远程模块，怎么画）。两段正交，任一轴的内容渲染器都可以取任一档。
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

/** 渲染档（蓝图 10.1 三档信任梯）。三档是**怎么画**，三轴是**画在哪**，两者正交。 */
export const ModShellRendererTiers = ['t1', 't2', 't3'] as const

export type ModShellRendererTier = (typeof ModShellRendererTiers)[number]

/**
 * 渲染档描述符 —— **右侧栏面板与聊天工具卡共用同一把梯子**（10.7 缝合判决：渲染只有三档梯，
 * 不为「自定义 entry 的渲染器」长出第四种渲染机制）。
 *  - `t1` = 声明式卡片 DSL（壳用 CardKit 词表渲染，mod 零渲染代码，任何信任级）；
 *  - `t2` = 沙箱 HTML（复用 `@velaros-ai/html-artifacts` 的 iframe 运行时，任何信任级）；
 *  - `t3` = 原生 React 远程模块（仅 bundled-official / marketplace-signed，W3 实装）。
 *
 * `t2.html` 是**已解析完的** HTML 正文：mod 可以在 manifest 里写 `entry`（pack 目录内的相对
 * 路径），由主进程的有界读取在解析后填成 `html`——渲染侧因此永远拿不到「还没读盘的载荷」，
 * 不必自己判两种缺席，也不需要第二条从渲染进程读 mod 文件的路。
 */
export type ModShellRenderer =
  | { tier: 't1'; card: ModT1Card }
  | { tier: 't2'; html: string }
  | { tier: 't3'; moduleId: string; exportName?: string }

/** 右侧栏选项卡。 */
export interface ModShellSidePanelItem extends ModShellContributionBase {
  title: string
  label?: string
  renderer: ModShellRenderer
}

/**
 * 自定义工具结果卡（10.7 开放数据面的**渲染**那一半）。
 *
 * 分工写死：**数据形状**归 agent 节（mod 的工具产出什么，走 Agent protocol 的开放数据面）；
 * **渲染模板**归 `ui` 节。因此这里只有 `toolName`（指向 mod 自己 agent 节声明的工具）+ 一个
 * 渲染档描述符，没有任何数据契约字段——两节各自演进，谁也不冻结谁。
 */
export interface ModShellToolCardItem {
  /** mod 自己 agent 节声明的工具名；不得覆盖壳内置工具的渲染器（单工具单 owner）。 */
  toolName: string
  renderer: ModShellRenderer
}

/** 一个 mod 的 `ui.dock` / `ui.actions` / `ui.sidePanels` / `ui.toolCards` 解析结果。 */
export interface ModShellContributionDeclaration {
  dock: readonly ModShellDockItem[]
  actions: readonly ModShellActionItem[]
  sidePanels: readonly ModShellSidePanelItem[]
  toolCards: readonly ModShellToolCardItem[]
}

/* ────────────────────────── T1 卡片 DSL（蓝图 10.2 词表） ─────────────────────────── */

/**
 * T1 词表 = 壳既有 CardKit 词汇的**数据化投影**，不发明新视觉语汇。
 *
 * 每个词条对得上 `@velaros-ai/ui` 里的真组件与真 props（`ActionCard` / `CardStatusPill` /
 * `CardMeta` / `CardDisclosure` / `CardFooter` / `CardTextButton` / `CardResultBlock` /
 * `ActionCardCode` / `ActionCardText`），**封闭集合、由官方演进**：mod 觉得词表不够用 → 走 T2，
 * 不走「加个自定义词条」。
 *
 * 配色不给自由度：`tone` 是封闭五值，经 `--action-card-accent` 取色。放开颜色 = 放开无障碍与
 * 暗色模式的责任，而那是壳的责任。
 */

/** `ActionCard` / `CardStatusPill` / `CardResultBlock` 的 tone 封闭五值。 */
export const ModT1Tones = ['neutral', 'info', 'success', 'warning', 'error'] as const

export type ModT1Tone = (typeof ModT1Tones)[number]

/** `ActionCard` 的 layout 封闭二值。 */
export const ModT1Layouts = ['row', 'stack'] as const

export type ModT1Layout = (typeof ModT1Layouts)[number]

/** `ActionCard` 的 density 封闭二值。 */
export const ModT1Densities = ['default', 'compact'] as const

export type ModT1Density = (typeof ModT1Densities)[number]

/** `CardStatusPill` 的 size 封闭二值。 */
export const ModT1PillSizes = ['default', 'mini'] as const

export type ModT1PillSize = (typeof ModT1PillSizes)[number]

/** `CardFooter` 的 align 封闭二值。 */
export const ModT1FooterAligns = ['right', 'between'] as const

export type ModT1FooterAlign = (typeof ModT1FooterAligns)[number]

/** `CardTextButton` 的 tone 封闭三值。 */
export const ModT1TextButtonTones = ['approve', 'reject', 'neutral'] as const

export type ModT1TextButtonTone = (typeof ModT1TextButtonTones)[number]

/**
 * 文本位 —— 字面量 或**结果字段绑定**。
 *
 * 绑定是 T1 能当工具结果卡用的全部原因：模板住 manifest（静态），数据来自运行时的工具调用。
 * `bind` 是**点分路径**（`result.items.0.name`），不是表达式——没有函数、没有运算、没有条件；
 * 取不到值就用 `fallback`（缺省空串）。为什么不给表达式语言：表达式 = 代码进 manifest，
 * 越过 §3.2 的四处白名单，且不可静态审计。
 *
 * 绑定根是**封闭集合**（见 `ModT1BindRoots`）：面板档没有数据上下文，绑定一律回落 `fallback`。
 */
export type ModT1Text = string | { bind: string; fallback?: string }

/** 绑定路径的封闭根位（工具卡上下文）。 */
export const ModT1BindRoots = ['result', 'args', 'status', 'error', 'progress', 'toolName'] as const

export type ModT1BindRoot = (typeof ModT1BindRoots)[number]

/** 子件类型闭集（词表本体；未知类型降级为占位子件，不整卡拒载）。 */
export const ModT1NodeKinds = [
  'text',
  'code',
  'statusPill',
  'meta',
  'resultBlock',
  'disclosure',
  'footer',
  'textButton',
] as const

export type ModT1NodeKind = (typeof ModT1NodeKinds)[number]

export type ModT1Node =
  /** `ActionCardText`（`<div class="velar-action-card-text">`）。 */
  | { kind: 'text'; text: ModT1Text }
  /** `ActionCardCode`（`<code class="velar-action-card-code">`）。 */
  | { kind: 'code'; text: ModT1Text }
  /** `CardStatusPill`。 */
  | { kind: 'statusPill'; text: ModT1Text; tone?: ModT1Tone; size?: ModT1PillSize }
  /** `CardMeta`（`iconId` 走 bundled 图标词表，不是组件引用）。 */
  | { kind: 'meta'; text: ModT1Text; iconId?: string }
  /** `CardResultBlock`。 */
  | { kind: 'resultBlock'; text: ModT1Text; tone?: ModT1Tone }
  /** `CardDisclosure`（原生 details/summary + 自动 caret）。 */
  | { kind: 'disclosure'; summary: ModT1Text; defaultOpen?: boolean; children: readonly ModT1Node[] }
  /** `CardFooter`。 */
  | { kind: 'footer'; align?: ModT1FooterAlign; children: readonly ModT1Node[] }
  /** `CardTextButton`；动作走 10.4 意图闭集（`builtin-callback` 物理不可声明）。 */
  | {
      kind: 'textButton'
      text: ModT1Text
      tone?: ModT1TextButtonTone
      iconId?: string
      command: ModShellCommand
    }
  /**
   * **降级占位**：词表不认识的子件类型。
   *
   * 蓝图 10.1 的失败模式原句——「词条不认识 → 该词条降级为纯文本，卡不碎」。壳的词表会往前长，
   * 老壳遇到新词条必须还能把卡画出来，否则用户装了新 mod 看到的是整卡消失。
   */
  | { kind: 'unsupported'; declaredKind: string }

/** 卡容器 = `ActionCard`（cva 封闭三轴 + 图标 + 标题 + 正文 + 动作区）。 */
export interface ModT1Card {
  /** 缺省时：工具卡按运行态推 tone（running=info / error=error / 完成=success），面板档 neutral。 */
  tone?: ModT1Tone
  layout?: ModT1Layout
  density?: ModT1Density
  iconId?: string
  title: ModT1Text
  description?: ModT1Text
  /** `ActionCard` 的 children（正文子件序列）。 */
  body: readonly ModT1Node[]
  /** `ActionCard` 的 `actions` 槽（右侧动作区子件序列）。 */
  actions: readonly ModT1Node[]
}
