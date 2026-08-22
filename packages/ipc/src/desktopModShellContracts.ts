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
 * 本文件分四段：**轴**（dock / actions / sidePanels / pages / toolCards，画在哪）、**渲染档**
 * （T1 词表 / T2 沙箱 / T3 原生模块，怎么画）、**具名可替换槽位**（换掉哪个内置件，10.5）、
 * **能力调用总线**（副作用怎么出去，10.4）。轴与档正交，任一轴的内容渲染器都可以取任一档。
 *
 * **版本化**：槽位清单与每格槽位的 props 是**壳 API**（{@link ModShellSlotContractVersion}），
 * 变更走契约评审 + `engines.shell` 兼容轴；三轴与渲染档词表同理由官方演进，mod 不能发明新词条。
 */

/** 命令 = 声明式意图闭集（蓝图 10.4）。函数 / 回调永远不进 manifest。 */
export const ModShellCommandKinds = [
  'send-prompt',
  'open-panel',
  'invoke-capability',
  'open-url',
] as const

export type ModShellCommandKind = (typeof ModShellCommandKinds)[number]

/**
 * T3 档的代码 handler 位（蓝图 10.4 末条：**代码 handler 仅 T3**）。
 *
 * 它**不是**声明式意图，因此不进 {@link ModShellCommandKinds}：那个闭集的定义性质是「可索引、
 * 可权限审计、可在 headless 宿主上不激活」，而 handler 是真代码。解析器只在**信任级放行 T3**
 * 时才产出它（`bundled-official` / `marketplace-signed`），与 `renderer.tier === 't3'` 同一道门
 * ——handler 的信任级门与 T3 的信任级门不该有第二套语义。
 */
export const ModShellNativeCommandKind = 'code-handler'

export type ModShellCommand =
  | { kind: 'send-prompt'; prompt: string }
  | {
      kind: 'invoke-capability'
      capabilityId: string
      /** callable capability 的操作名（能力是一张操作表，没有「默认操作」可猜）。 */
      operation: string
      input?: Readonly<Record<string, unknown>>
    }
  | { kind: 'open-panel'; panelId: string }
  | { kind: 'open-url'; url: string }
  | { kind: typeof ModShellNativeCommandKind; module: ModShellNativeModule }

/**
 * 可见性条件闭集（蓝图 10.3）：**只认已登记的条件键，不是谓词函数**。
 *
 * `space` 的取值是 Desktop 的工作区空间字面量（全集见 `WorkspaceSpaceKind`，此处刻意不抄一份
 * 值列表——抄的那份会随新空间漂）；类型用 `string` 而不引 Desktop 枚举，是因为协议包不依赖
 * 应用层闭集，归一发生在壳的解析器里（`isWorkspaceSpaceKind` 过滤，认不出的值丢弃）。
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
 * T3 原生档的信任级门（蓝图 10.1）—— **同进程同渲染树 = 没有隔离，只有责任**。
 *
 * 错误边界防的是 bug，防不了恶意；防恶意只能靠签名与审核，所以这道门是信任级而不是沙箱。
 * 值域取自 mod 激活态描述符的 `trust`（领域 Loader 判定），壳不自己发明信任级。
 */
export const ModShellNativeTierTrustLevels = ['bundled-official', 'marketplace-signed'] as const

export type ModShellNativeTierTrustLevel = (typeof ModShellNativeTierTrustLevels)[number]

export function isModShellNativeTierTrusted(trust: string): boolean {
  return (ModShellNativeTierTrustLevels as readonly string[]).includes(trust)
}

/**
 * T3 原生模块（**已解析完的**装载载荷）。
 *
 * `source` 是模块 JS 正文：mod 在 manifest 里写 `entry`（pack 目录内的相对路径），由**主进程**
 * 的有界读取（扩展名白名单 + 体积上限 + 目录包含）读成正文随快照下发——与 T2 的 `html` 逐字
 * 同一条判决（10.11 判决5）：**不开渲染层读 pack 文件的 IPC**，第二条跨进程读盘通道 = 第二组
 * 越界面，而最弱的那份决定实际水位。
 *
 * 装载机制（渲染侧）：`source` → Blob URL → 动态 `import()`。**不 eval 字符串**——`eval` /
 * `new Function` 会把模块作用域摊进壳的词法环境，也让 CSP 无法区分「装了个 mod」与「注入了一段脚本」。
 */
export interface ModShellNativeModule {
  /** 逻辑模块 id（装载缓存键 + 审计标识；不是路径）。 */
  moduleId: string
  /** 取哪个导出；缺省 `default`。 */
  exportName?: string
  /** 模块 JS 正文（主进程已读完）。 */
  source: string
}

/**
 * 渲染档描述符 —— **右侧栏面板与聊天工具卡共用同一把梯子**（10.7 缝合判决：渲染只有三档梯，
 * 不为「自定义 entry 的渲染器」长出第四种渲染机制）。
 *  - `t1` = 声明式卡片 DSL（壳用 CardKit 词表渲染，mod 零渲染代码，任何信任级）；
 *  - `t2` = 沙箱 HTML（复用 `@velaros-ai/html-artifacts` 的 iframe 运行时，任何信任级）；
 *  - `t3` = 原生 React 模块（仅 bundled-official / marketplace-signed，见
 *    {@link ModShellNativeTierTrustLevels}）。
 *
 * `t2.html` 与 `t3.module.source` 都是**已解析完的**载荷：mod 在 manifest 里写 `entry`
 * （pack 目录内的相对路径），由主进程的有界读取在解析后填成正文——渲染侧因此永远拿不到
 * 「还没读盘的载荷」，不必自己判两种缺席，也不需要第二条从渲染进程读 mod 文件的路。
 */
export type ModShellRenderer =
  | { tier: 't1'; card: ModT1Card }
  | { tier: 't2'; html: string }
  | { tier: 't3'; module: ModShellNativeModule }

/** 右侧栏选项卡。 */
export interface ModShellSidePanelItem extends ModShellContributionBase {
  title: string
  label?: string
  renderer: ModShellRenderer
}

/**
 * 外部 Mod 的独立页面声明。
 *
 * 这里刻意没有 `path` / 全局 `pageId`：包只能给自己命名空间里的局部 `id`，Host 再派生
 * `mod-page:<encoded-mod-id>:<local-id>` 与 `/mods/<encoded-mod-id>/<local-id>`。这样外部包既不能
 * 抢占 `/settings` 等内置路径，也不能伪造一个内置 PageId；路由所有权始终留在产品壳。
 */
export interface ModShellPageItem {
  /** Mod 命名空间内的局部 id；主进程已校验为小写 slug。 */
  id: string
  /** v1 为字面量；运行时 locale 合并链落地后可扩展为资源键。 */
  label: string
  iconId?: string
  order: number
  /** 是否进入主侧边栏；false 的页面仍可由受控入口或深链打开。 */
  showInSidebar: boolean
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

/* ───────────────────── 具名可替换槽位（蓝图 10.5 裁决四） ───────────────────── */

/**
 * 槽位契约版本 —— **壳 API 的一部分**（10.5 铁律1：封闭集合，由官方演进，兼容性走 `engines.shell`）。
 *
 * 变更这个数字的含义：下面的 {@link ModShellSlotIds} 或任一槽位的 props 形状变了。**它不是
 * 版本号装饰**——每加一格槽位、每改一个 props 字段，壳就多冻结一处内部形状，因此改动走契约评审。
 */
export const ModShellSlotContractVersion = 1

/**
 * v1 槽位清单 —— **一份可以拒绝加长的清单**（10.5）。
 *
 * 「以我们为主体」的机械落点就是它：清单外的内置件不可替换，替换的唯一合法通道是这张表，
 * 运行时打补丁（改原型 / 覆盖导出 / 拦截 render / 全局 registry 即时改写）一律禁止。
 */
export const ModShellSlotIds = ['message.markdown', 'message.codeBlock'] as const

export type ModShellSlotId = (typeof ModShellSlotIds)[number]

/**
 * `message.markdown` 的 props 契约。
 *
 * 由 `MessageMarkdownBlock` / `StreamingTextBlock`（`@velaros-ai/ui` 的
 * `conversation/blocks/MessageMarkdownBlocks.tsx`）的真实 props **收窄**而来：只留替换件真正需要
 * 的两位，不透传 `TextBlock` 等内核类型——props 越宽，壳的内部形状被冻结得越多。
 *
 * 铁律（10.1 跨档铁律①）：替换件**不得自带揭示层**。`isStreaming` 只用来调整静态呈现
 * （如尾标记 / 占位），不是让替换件自己做逐字动画——屏显节奏的唯一权威是 `ChatStreamPacer`。
 */
export interface ModShellMarkdownSlotProps {
  /** 已按流式规则准备好的 markdown 正文。 */
  text: string
  /** 该消息是否仍在流式产出。 */
  isStreaming: boolean
}

/**
 * `message.codeBlock` 的 props 契约。
 *
 * 由 `useMessageMarkdownComponents(...)` 内的 `ExpandableCodeBlockFrame` /
 * `RenderableHtmlCodeBlockFrame` 的真实入参收窄而来（高亮 / 图表 / 可运行是 mod 最想改的一格）。
 */
export interface ModShellCodeBlockSlotProps {
  /** 代码围栏的语言标注（小写；无标注为空串）。 */
  language: string
  code: string
  /** 该代码块是否仍在流式产出（尾块未闭合时为真）。 */
  isStreaming: boolean
}

/** 槽位 id → props 契约（替换件的入参由此单源派生）。 */
export interface ModShellSlotPropsById {
  'message.markdown': ModShellMarkdownSlotProps
  'message.codeBlock': ModShellCodeBlockSlotProps
}

/**
 * 一条槽位替换声明。
 *
 * 替换件**只能是 T3**（10.5 铁律3）：槽位替换是往壳的渲染树里插一个内置件的替身，
 * 声明式词表（T1）表达不了，沙箱（T2）又拿不到宿主 props——所以它天然是原生档，
 * 也就天然吃 T3 的信任级门。
 */
export interface ModShellSlotItem {
  slotId: ModShellSlotId
  module: ModShellNativeModule
}

/**
 * 一个 mod 的 `ui.dock` / `ui.actions` / `ui.sidePanels` / `ui.pages` / `ui.toolCards` /
 * `ui.slots` 解析结果。
 */
export interface ModShellContributionDeclaration {
  dock: readonly ModShellDockItem[]
  actions: readonly ModShellActionItem[]
  sidePanels: readonly ModShellSidePanelItem[]
  pages: readonly ModShellPageItem[]
  toolCards: readonly ModShellToolCardItem[]
  slots: readonly ModShellSlotItem[]
}

/* ─────────────── invoke-capability broker 总线（蓝图 10.4 第三条意图） ─────────────── */

/**
 * 一次能力调用请求（渲染进程 → 主进程）。
 *
 * `origin` 是**审计身份**，不是授权凭据：主进程不拿它当许可证，而是拿它回查 mod 激活态与信任级
 * ——渲染层能声明的东西，主进程一律重新判一遍。
 */
export interface ModCapabilityInvocationRequest {
  capabilityId: string
  operation: string
  input?: Readonly<Record<string, unknown>>
  /** 发起的贡献 id（`mod.<modId>.<itemId>`）。 */
  contributionId: string
  /** 发起 mod 的 id（壳自身的内置贡献不走这条总线）。 */
  modId: string
}

/**
 * 能力调用结果 —— **四态封闭**，每一态都对应一个明确的失败语义。
 *
 * 为什么不把失败折成一个 `ok: false`：`denied`（权限门拒了）与 `unavailable`（能力压根没注册）
 * 对 mod 作者是两件完全不同的事，糊成一个布尔会让「我该去申请权限」和「这个宿主没这个能力」
 * 无法区分。
 */
export type ModCapabilityInvocationResult =
  | { status: 'ok'; result: unknown }
  /** 权限门拒绝（含默认 deny：宿主没注入策略时的地板行为）。 */
  | { status: 'denied'; reason: string }
  /** 能力 / 操作在本宿主不存在（fail-closed，不猜近似操作）。 */
  | { status: 'unavailable'; reason: string }
  /** 能力自身执行失败（越界的是实现，不是权限）。 */
  | { status: 'failed'; reason: string }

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
