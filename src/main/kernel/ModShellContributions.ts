import { toOptional } from '@velaros-ai/core'
import { z } from 'zod'

import {
  isModShellNativeTierTrusted,
  type ModShellActionItem,
  type ModShellCommand,
  ModShellCommandKinds,
  type ModShellDockItem,
  ModShellNativeCommandKind,
  ModShellNativeTierTrustLevels,
  type ModShellPageItem,
  type ModShellSidePanelItem,
  type ModShellSlotId,
  ModShellSlotIds,
  type ModShellWhenCondition,
  type ModT1Card,
  ModT1Densities,
  ModT1FooterAligns,
  ModT1Layouts,
  type ModT1Node,
  ModT1PillSizes,
  type ModT1Text,
  ModT1TextButtonTones,
  ModT1Tones,
} from '@velaros/ipc'

/**
 * `velaros.mod.json` 的 **`ui.dock` / `ui.actions` / `ui.sidePanels` / `ui.pages` / `ui.toolCards` /
 * `ui.slots`** 解析器 —— 产品壳自有，kernel / agent 不参与（蓝图 §十 10.3 / 10.5 / 10.7）。
 *
 * dock/actions/sidePanels/pages 是壳轴（画在哪），`toolCards` 是聊天流里的自定义工具结果卡
 * （10.7 缝合的渲染那一半），
 * `slots` 是具名可替换槽位（换掉哪个内置件，10.5）；它们的内容都走同一把**渲染档梯子**
 * （T1 词表 / T2 沙箱 / T3 原生模块），本文件同时解析这几段。
 *
 * **信任级门在这一层**（{@link ModShellParseOptions.trust}）：T3 原生档与 `code-handler` 命令
 * 只对 `bundled-official` / `marketplace-signed` 放行。为什么门开在解析器而不是渲染侧：拒载点
 * 越早，越权载荷越不会存在于任何一份下发数据里——渲染侧根本拿不到它，也就不需要在那边再判一次
 * 「这份载荷该不该信」。trust 是**传进来的**（来自 mod 激活态描述符），解析器不自己判信任级，
 * 因此仍是纯函数。
 *
 * 与 `ModUiSettings.ts` 同一文件族、同一套宽容解析铁律（ForgivingSchema 式：**形态宽容、
 * 语义零宽容**）：
 *  - 形态宽容：`ui` 不是对象 / 某根轴不是数组 → 该轴按空处理，绝不把整个 mod 拒载；
 *    未知多余键一律 strip，不 strict 报错；
 *  - 逐条隔离：一个坏项只丢它自己，同批的好项照常物化；
 *  - 语义零宽容：缺 `id` / 缺 `command` / 命令不在 10.4 闭集 / 面板缺渲染档 —— 这些**没有正确
 *    的猜法**，丢弃 + 留可读诊断，绝不猜一个默认值蒙混过去（那会让 mod 作者永远发现不了拼写错误）；
 *  - 诊断进设置页的 mod 注册表（高级视图），不静默吞。
 *
 * 安全落点：解析器永远不产出壳自身的 `builtin-callback` 回调位，也不产出渲染节点——它只产出
 * 10.4 的四条声明式意图，外加**过了信任级门的** `code-handler` 与 T3 描述符。谁能进渲染树因此
 * 是一处可枚举的判定，不是散在渲染侧的若干 if。
 *
 * 本解析器产出的是**草案**（{@link ModShellContributionDeclarationDraft}）：T2 的 `entry` 与 T3
 * 的模块入口（都是 pack 目录内的相对路径）此时还没读盘。读盘是 IO，归 {@link ModShellAssets}
 * 的解析器；本文件因此保持纯函数——构造级探针可以直驱它，不需要文件系统。
 */

/** T2 载荷在解析期的两种形态：manifest 内联 HTML，或 pack 目录内的入口文件。 */
export type ModShellT2Source = { kind: 'inline'; html: string } | { kind: 'entry'; path: string }

/** T3 原生模块在解析期的草案：`entry` 是 pack 目录内的相对路径，尚未读盘。 */
export interface ModShellNativeModuleDraft {
  moduleId: string
  exportName?: string
  entry: string
}

/** 渲染档描述符（解析期草案形态；T2 / T3 载荷尚未读盘）。 */
export type ModShellRendererDraft =
  | { tier: 't1'; card: ModT1Card }
  | { tier: 't2'; source: ModShellT2Source }
  | { tier: 't3'; module: ModShellNativeModuleDraft }

/** 声明式意图（10.4 四条闭集）：manifest 形状与运行时形状逐字相同，无需草案位。 */
type ModShellDeclarativeCommand = Exclude<
  ModShellCommand,
  { kind: typeof ModShellNativeCommandKind }
>

/** 命令草案：`code-handler` 的模块尚未读盘，其余四条与运行时形状逐字相同。 */
export type ModShellCommandDraft =
  | ModShellDeclarativeCommand
  | { kind: typeof ModShellNativeCommandKind; module: ModShellNativeModuleDraft }

export type ModShellDockItemDraft = Omit<ModShellDockItem, 'command'> & {
  command: ModShellCommandDraft
}

export type ModShellActionItemDraft = Omit<ModShellActionItem, 'command'> & {
  command: ModShellCommandDraft
}

type ModShellSidePanelItemDraft = Omit<ModShellSidePanelItem, 'renderer'> & {
  renderer: ModShellRendererDraft
}

type ModShellPageItemDraft = Omit<ModShellPageItem, 'renderer'> & {
  renderer: ModShellRendererDraft
}

interface ModShellToolCardItemDraft {
  toolName: string
  renderer: ModShellRendererDraft
}

interface ModShellSlotItemDraft {
  slotId: ModShellSlotId
  module: ModShellNativeModuleDraft
}

export interface ModShellContributionDeclarationDraft {
  dock: readonly ModShellDockItemDraft[]
  actions: readonly ModShellActionItemDraft[]
  sidePanels: readonly ModShellSidePanelItemDraft[]
  pages: readonly ModShellPageItemDraft[]
  toolCards: readonly ModShellToolCardItemDraft[]
  slots: readonly ModShellSlotItemDraft[]
}

/**
 * 解析选项 —— **信任级必须显式传入**，没有默认值。
 *
 * 为什么不给默认（哪怕是 fail-closed 的空串）：这是一道安全门，默认值会让「忘了接线」和
 * 「这个 mod 确实不受信」在代码里长得一模一样。要求每个调用点写出它拿到的信任级，
 * typecheck 就成了接线检查。
 */
interface ModShellParseOptions {
  /** mod 激活态描述符里的信任级（`bundled-official` / `marketplace-signed` / …）。 */
  trust: string
}

interface ModShellContributionsParseResult {
  declaration: Nullable<ModShellContributionDeclarationDraft>
  /** 可读诊断正文；进 pack 描述符的 `reasons`，在 mod 注册表页显示。 */
  diagnostics: readonly string[]
}

/** mod 贡献的默认排序位：落在 builtin（100）之后，用户先看到产品自身的按钮。 */
const DefaultModShellContributionOrder = 1000

const CommandKindSet: ReadonlySet<string> = new Set(ModShellCommandKinds)

const WhenSchema = z
  .object({
    space: z.array(z.string().trim().min(1)).min(1).optional(),
    stageVisible: z.boolean().optional(),
    stageOpen: z.boolean().optional(),
    hasProjectStage: z.boolean().optional(),
    debugFeatures: z.boolean().optional(),
  })
  .strip()

const SendPromptCommandSchema = z.object({
  kind: z.literal('send-prompt'),
  prompt: z.string().trim().min(1),
})

const OpenPanelCommandSchema = z.object({
  kind: z.literal('open-panel'),
  panelId: z.string().trim().min(1),
})

// `operation` 必填：callable capability 是一张操作表，「默认操作」没有正确的猜法——
// 猜错的后果是调到另一个副作用上，这类错误必须在解析期就变成拒载 + 诊断。
const InvokeCapabilityCommandSchema = z.object({
  kind: z.literal('invoke-capability'),
  capabilityId: z.string().trim().min(1),
  operation: z.string().trim().min(1),
  input: z.record(z.string(), z.unknown()).optional(),
})

const OpenUrlCommandSchema = z.object({
  kind: z.literal('open-url'),
  url: z.string().trim().min(1),
})

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function describeIssue(error: unknown): string {
  if (error instanceof z.ZodError)
    return error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('；')
  return error instanceof Error ? error.message : String(error)
}

/**
 * T3 放行判据 —— **一处算清，逐处引用**。
 *
 * `allowed` 由信任级算出（{@link isModShellNativeTierTrusted}），`trust` 只用于诊断正文：
 * 拒载时告诉 mod 作者「你是什么信任级」，否则他只会看到一句「不支持 t3」而无从下手。
 */
interface ModShellNativeGate {
  allowed: boolean
  trust: string
}

function rejectNativeTier(what: string, where: string, gate: ModShellNativeGate): string {
  return `${where} 的 ${what} 属 T3 原生档，限信任级 ${ModShellNativeTierTrustLevels.join(
    ' / '
  )}（当前 ${gate.trust || '未知'}），已跳过。`
}

/** T3 模块引用：`moduleId` 是身份（缓存键 / 审计），`entry` 是 pack 目录内的相对路径。 */
function parseNativeModule(
  raw: Record<string, unknown>,
  what: string,
  where: string,
  gate: ModShellNativeGate,
  diagnostics: string[]
): Nullable<ModShellNativeModuleDraft> {
  if (!gate.allowed) {
    diagnostics.push(rejectNativeTier(what, where, gate))
    return null
  }
  const moduleId = parseOptionalText(raw.moduleId)
  if (!moduleId) {
    diagnostics.push(`${where} 的 ${what} 缺少 moduleId，已跳过。`)
    return null
  }
  const entry = parseOptionalText(raw.entry)
  if (!entry) {
    diagnostics.push(`${where} 的 ${what} 缺少 entry（pack 目录内的模块入口），已跳过。`)
    return null
  }

  // 没声明导出名的模块不带 exportName 键（渲染层按缺席回落 default）。
  const draft: ModShellNativeModuleDraft = { moduleId, entry }
  const exportName = parseOptionalText(raw.exportName)
  if (exportName) draft.exportName = exportName
  return draft
}

/**
 * 声明式意图（10.4 四条闭集）；失败返回 null 并留诊断——命令是贡献的存在理由，
 * 没有它这条贡献就是死按钮。
 */
function parseDeclarativeCommand(
  raw: unknown,
  where: string,
  diagnostics: string[]
): Nullable<ModShellDeclarativeCommand> {
  if (!isPlainRecord(raw)) {
    diagnostics.push(`${where} 的 command 不是对象，已跳过该项。`)
    return null
  }
  const kind = raw.kind
  if (kind === ModShellNativeCommandKind) {
    diagnostics.push(
      `${where} 的 command 不接受 code-handler（代码 handler 只能挂在 ui.dock / ui.actions 的轴项上），已跳过该项。`
    )
    return null
  }
  if (typeof kind !== 'string' || !CommandKindSet.has(kind)) {
    diagnostics.push(
      `${where} 的 command.kind「${String(kind)}」不在闭集 ${ModShellCommandKinds.join('|')} 内，已跳过该项。`
    )
    return null
  }

  try {
    switch (kind) {
      case 'send-prompt':
        return SendPromptCommandSchema.parse(raw)
      case 'open-panel':
        return OpenPanelCommandSchema.parse(raw)
      case 'invoke-capability':
        return InvokeCapabilityCommandSchema.parse(raw)
      default:
        return OpenUrlCommandSchema.parse(raw)
    }
  } catch (error) {
    diagnostics.push(`${where} 的 command 解析失败，已跳过该项：${describeIssue(error)}`)
    return null
  }
}

/**
 * 轴项的命令位 —— 声明式意图 **或** T3 代码 handler。
 *
 * `code-handler` 只在这里收（dock / actions），且要过信任级门：T1 词表里的按钮永远只有声明式
 * 意图（见 {@link parseDeclarativeCommand}）——一张能跑原生代码的 T1 卡就不是 T1 了，
 * 档位判据（谁写渲染代码）会当场糊掉。
 */
function parseCommand(
  raw: unknown,
  where: string,
  gate: ModShellNativeGate,
  diagnostics: string[]
): Nullable<ModShellCommandDraft> {
  if (isPlainRecord(raw) && raw.kind === ModShellNativeCommandKind) {
    const module = parseNativeModule(raw, 'code-handler', where, gate, diagnostics)
    return module === null ? null : { kind: ModShellNativeCommandKind, module }
  }
  return parseDeclarativeCommand(raw, where, diagnostics)
}

function parseWhen(
  raw: unknown,
  where: string,
  diagnostics: string[]
): Nullable<ModShellWhenCondition> {
  if (raw === undefined || raw === null) return null
  if (!isPlainRecord(raw)) {
    diagnostics.push(`${where} 的 when 不是对象，已忽略该条件（贡献照常物化）。`)
    return null
  }
  try {
    const parsed = WhenSchema.parse(raw)
    return Object.keys(parsed).length > 0 ? parsed : null
  } catch (error) {
    diagnostics.push(`${where} 的 when 解析失败，已忽略该条件：${describeIssue(error)}`)
    return null
  }
}

function parseOrder(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : DefaultModShellContributionOrder
}

function parseOptionalText(raw: unknown): Nullable<string> {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : null
}

function parseRequiredText(
  raw: unknown,
  field: string,
  where: string,
  diagnostics: string[]
): Nullable<string> {
  const value = parseOptionalText(raw)
  if (!value) {
    diagnostics.push(`${where} 缺少 ${field}，已跳过该项。`)
    return null
  }
  return value
}

interface ParsedItemBase {
  id: string
  order: number
  iconId: Nullable<string>
  when: Nullable<ModShellWhenCondition>
}

function parseItemBase(
  raw: unknown,
  axis: string,
  index: number,
  diagnostics: string[]
): Nullable<{ record: Record<string, unknown>; base: ParsedItemBase; where: string }> {
  const where = `ui.${axis}[${index}]`
  if (!isPlainRecord(raw)) {
    diagnostics.push(`${where} 不是对象，已跳过。`)
    return null
  }
  const id = parseRequiredText(raw.id, 'id', where, diagnostics)
  if (!id) return null

  return {
    record: raw,
    where: `ui.${axis}[${id}]`,
    base: {
      id,
      order: parseOrder(raw.order),
      iconId: parseOptionalText(raw.iconId),
      when: parseWhen(raw.when, `ui.${axis}[${id}]`, diagnostics),
    },
  }
}

function parseDockItem(
  raw: unknown,
  index: number,
  gate: ModShellNativeGate,
  diagnostics: string[]
): Nullable<ModShellDockItemDraft> {
  const parsed = parseItemBase(raw, 'dock', index, diagnostics)
  if (!parsed) return null

  const label = parseRequiredText(parsed.record.label, 'label', parsed.where, diagnostics)
  if (!label) return null
  const command = parseCommand(parsed.record.command, parsed.where, gate, diagnostics)
  if (!command) return null

  return {
    id: parsed.base.id,
    order: parsed.base.order,
    iconId: toOptional(parsed.base.iconId),
    when: toOptional(parsed.base.when),
    label,
    tooltip: toOptional(parseOptionalText(parsed.record.tooltip)),
    badge: toOptional(parseOptionalText(parsed.record.badge)),
    command,
  }
}

function parseActionItem(
  raw: unknown,
  index: number,
  gate: ModShellNativeGate,
  diagnostics: string[]
): Nullable<ModShellActionItemDraft> {
  const parsed = parseItemBase(raw, 'actions', index, diagnostics)
  if (!parsed) return null

  // tooltip 是图标按钮唯一的可读身份（按钮上没有文字），缺了就是一个无障碍黑洞。
  const tooltip = parseRequiredText(parsed.record.tooltip, 'tooltip', parsed.where, diagnostics)
  if (!tooltip) return null
  const command = parseCommand(parsed.record.command, parsed.where, gate, diagnostics)
  if (!command) return null

  return {
    id: parsed.base.id,
    order: parsed.base.order,
    iconId: toOptional(parsed.base.iconId),
    when: toOptional(parsed.base.when),
    tooltip,
    command,
  }
}

/* ─────────────────────── T1 卡片 DSL（蓝图 10.2 词表的解析器） ─────────────────────── */

/**
 * 词表的**封闭枚举解析**：不在闭集内 → 回落默认值 + 诊断，不丢整卡。
 *
 * 为什么 tone/layout 这类是形态宽容而不是语义零宽容：它们有**唯一正确的默认值**
 * （cva 的 defaultVariants），猜不出别的花样；而缺 `id` / 坏 `command` 没有正确的猜法。
 * 「有没有正确的猜法」就是宽容与不宽容的分界线。
 */
function parseEnum<T extends string>(
  raw: unknown,
  values: readonly T[],
  field: string,
  where: string,
  diagnostics: string[]
): Nullable<T> {
  if (raw === undefined || raw === null) return null
  if (typeof raw === 'string' && (values as readonly string[]).includes(raw)) return raw as T

  diagnostics.push(
    `${where} 的 ${field}「${String(raw)}」不在闭集 ${values.join('|')} 内，已回落默认值。`
  )
  return null
}

/** 绑定路径：点分标识符序列（`result.items.0.name`），不是表达式。 */
const BindPathPattern = /^[A-Za-z_$][\w$]*(?:\.[\w$-]+)*$/u

/** 文本位：字面量字符串 或 `{ bind, fallback? }` 绑定；其余形态回落空串 + 诊断。 */
function parseText(raw: unknown, field: string, where: string, diagnostics: string[]): ModT1Text {
  if (typeof raw === 'string') return raw
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw)
  if (isPlainRecord(raw)) {
    const bind = parseOptionalText(raw.bind)
    if (bind && BindPathPattern.test(bind)) {
      const fallback = parseOptionalText(raw.fallback)
      return fallback === null ? { bind } : { bind, fallback }
    }
    diagnostics.push(
      `${where} 的 ${field} 绑定路径「${String(raw.bind)}」不是点分字段路径，已按空文本处理。`
    )
    return ''
  }
  if (raw !== undefined && raw !== null) {
    diagnostics.push(`${where} 的 ${field} 不是文本也不是绑定，已按空文本处理。`)
  }
  return ''
}

/**
 * 子件嵌套深度上限。
 *
 * disclosure / footer 可以套子件，但**不是任意深的树**：深到一定程度既画不出好卡，也让渲染
 * 递归失去可预期的成本上限。超限的子件降级成占位（与未知词条同一条路），不丢整卡。
 */
const MaxModT1NodeDepth = 4

function parseNodeList(
  raw: unknown,
  field: string,
  where: string,
  depth: number,
  diagnostics: string[]
): ModT1Node[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) {
    diagnostics.push(`${where} 的 ${field} 不是数组，已按空处理。`)
    return []
  }
  return raw.map((item, index) =>
    parseNode(item, `${where}.${field}[${index}]`, depth, diagnostics)
  )
}

/**
 * 单个子件 —— **未知类型不拒载，降级成占位子件**（蓝图 10.1 的 T1 失败模式原句）。
 *
 * 词表会往前长；老壳遇到新词条时整卡消失是最坏的失败模式，因为用户看不出是壳旧了还是 mod 坏了。
 * 占位子件把「这里本来有个东西，你的壳还不认识它」显式画出来。
 */
function parseNode(raw: unknown, where: string, depth: number, diagnostics: string[]): ModT1Node {
  if (!isPlainRecord(raw)) {
    diagnostics.push(`${where} 不是对象，已降级为占位子件。`)
    return { kind: 'unsupported', declaredKind: typeof raw }
  }
  // 形态宽容：`kind` 与 `type` 都收（manifest 作者两种写法都很自然，语义无歧义）。
  const declaredKind = parseOptionalText(raw.kind) ?? parseOptionalText(raw.type) ?? ''
  if (depth > MaxModT1NodeDepth) {
    diagnostics.push(`${where} 的嵌套超过 ${MaxModT1NodeDepth} 层，已降级为占位子件。`)
    return { kind: 'unsupported', declaredKind }
  }

  switch (declaredKind) {
    case 'text':
      return { kind: 'text', text: parseText(raw.text, 'text', where, diagnostics) }
    case 'code':
      return { kind: 'code', text: parseText(raw.text, 'text', where, diagnostics) }
    case 'statusPill':
      return {
        kind: 'statusPill',
        text: parseText(raw.text, 'text', where, diagnostics),
        tone: toOptional(parseEnum(raw.tone, ModT1Tones, 'tone', where, diagnostics)),
        size: toOptional(parseEnum(raw.size, ModT1PillSizes, 'size', where, diagnostics)),
      }
    case 'meta':
      return {
        kind: 'meta',
        text: parseText(raw.text, 'text', where, diagnostics),
        iconId: toOptional(parseOptionalText(raw.iconId)),
      }
    case 'resultBlock':
      return {
        kind: 'resultBlock',
        text: parseText(raw.text, 'text', where, diagnostics),
        tone: toOptional(parseEnum(raw.tone, ModT1Tones, 'tone', where, diagnostics)),
      }
    case 'disclosure':
      return {
        kind: 'disclosure',
        summary: parseText(raw.summary, 'summary', where, diagnostics),
        defaultOpen: raw.defaultOpen === true ? true : undefined,
        children: parseNodeList(raw.children, 'children', where, depth + 1, diagnostics),
      }
    case 'footer':
      return {
        kind: 'footer',
        align: toOptional(parseEnum(raw.align, ModT1FooterAligns, 'align', where, diagnostics)),
        children: parseNodeList(raw.children, 'children', where, depth + 1, diagnostics),
      }
    case 'textButton': {
      // 按钮的存在理由是它的动作：没有合法意图的按钮是死按钮，降级成占位比画出来更诚实。
      // 卡内按钮永不收 code-handler（gate 传 null）：T1 是零渲染代码档，动作也只能是声明式意图。
      const command = parseDeclarativeCommand(raw.command, where, diagnostics)
      if (!command) return { kind: 'unsupported', declaredKind }
      return {
        kind: 'textButton',
        text: parseText(raw.text, 'text', where, diagnostics),
        tone: toOptional(parseEnum(raw.tone, ModT1TextButtonTones, 'tone', where, diagnostics)),
        iconId: toOptional(parseOptionalText(raw.iconId)),
        command,
      }
    }
    default:
      diagnostics.push(`${where} 的子件类型「${declaredKind}」不在 T1 词表内，已降级为占位子件。`)
      return { kind: 'unsupported', declaredKind }
  }
}

/** 卡容器；缺 `title` 才丢整卡（标题是卡的身份，没有正确的猜法）。 */
function parseT1Card(raw: unknown, where: string, diagnostics: string[]): Nullable<ModT1Card> {
  if (!isPlainRecord(raw)) {
    diagnostics.push(`${where} 的 t1 渲染档 card 不是对象，已跳过。`)
    return null
  }
  const title = parseText(raw.title, 'title', where, diagnostics)
  if (title === '') {
    diagnostics.push(`${where} 的 t1 卡缺少 title，已跳过。`)
    return null
  }
  const description =
    raw.description === undefined || raw.description === null
      ? null
      : parseText(raw.description, 'description', where, diagnostics)

  return {
    tone: toOptional(parseEnum(raw.tone, ModT1Tones, 'tone', where, diagnostics)),
    layout: toOptional(parseEnum(raw.layout, ModT1Layouts, 'layout', where, diagnostics)),
    density: toOptional(parseEnum(raw.density, ModT1Densities, 'density', where, diagnostics)),
    iconId: toOptional(parseOptionalText(raw.iconId)),
    title,
    description: toOptional(description),
    body: parseNodeList(raw.body, 'body', where, 1, diagnostics),
    actions: parseNodeList(raw.actions, 'actions', where, 1, diagnostics),
  }
}

/**
 * 解析渲染档；档位缺席 / 不在闭集 / 载荷缺失 一律丢弃该贡献（没有正确的猜法）。
 *
 * `gate` 为 null 表示该落点**结构性**不收 T3（工具卡：10.11 判决4 明令不放行，与信任级无关），
 * 与「信任级不够」是两种拒载，诊断正文因此不同——mod 作者要能分清「换个信任级就行」和
 * 「这个落点永远不行」。
 */
function parseRenderer(
  raw: unknown,
  where: string,
  diagnostics: string[],
  gate: Nullable<ModShellNativeGate>
): Nullable<ModShellRendererDraft> {
  if (!isPlainRecord(raw)) {
    diagnostics.push(`${where} 缺少 renderer（渲染档），已跳过。`)
    return null
  }
  switch (raw.tier) {
    case 't1': {
      const card = parseT1Card(raw.card, where, diagnostics)
      if (!card) return null
      return { tier: 't1', card }
    }
    case 't2': {
      // 内联优先：两者都给时不猜「哪个才是真的」，用内联并留诊断。
      const html = parseOptionalText(raw.html)
      const entry = parseOptionalText(raw.entry)
      if (html && entry) {
        diagnostics.push(`${where} 的 t2 渲染档同时给了 html 与 entry，已采用 html。`)
      }
      if (html) return { tier: 't2', source: { kind: 'inline', html } }
      if (entry) return { tier: 't2', source: { kind: 'entry', path: entry } }
      diagnostics.push(`${where} 的 t2 渲染档缺少 html / entry 载荷，已跳过。`)
      return null
    }
    case 't3': {
      if (!gate) {
        diagnostics.push(`${where} 的落点不接受 t3 渲染档（工具卡限 T1 / T2），已跳过。`)
        return null
      }
      const module = parseNativeModule(raw, 't3 渲染档', where, gate, diagnostics)
      return module === null ? null : { tier: 't3', module }
    }
    default:
      diagnostics.push(
        `${where} 的 renderer.tier「${String(raw.tier)}」不在闭集 t1|t2|t3 内，已跳过。`
      )
      return null
  }
}

function parseSidePanelItem(
  raw: unknown,
  index: number,
  gate: ModShellNativeGate,
  diagnostics: string[]
): Nullable<ModShellSidePanelItemDraft> {
  const parsed = parseItemBase(raw, 'sidePanels', index, diagnostics)
  if (!parsed) return null

  const title = parseRequiredText(parsed.record.title, 'title', parsed.where, diagnostics)
  if (!title) return null
  const renderer = parseRenderer(parsed.record.renderer, parsed.where, diagnostics, gate)
  if (!renderer) return null

  return {
    id: parsed.base.id,
    order: parsed.base.order,
    iconId: toOptional(parsed.base.iconId),
    when: toOptional(parsed.base.when),
    title,
    label: toOptional(parseOptionalText(parsed.record.label)),
    renderer,
  }
}

/**
 * 页面局部 id 的公开词法：短、小写、可安全落进 Host 派生的 URL 段。
 * 不接受斜杠、点段、百分号或 Unicode 变体，避免编码前后出现路由别名。
 */
const ModShellPageLocalIdPattern = /^[a-z][a-z0-9-]{0,63}$/u

function parsePageItem(
  raw: unknown,
  index: number,
  gate: ModShellNativeGate,
  diagnostics: string[]
): Nullable<ModShellPageItemDraft> {
  const where = `ui.pages[${index}]`
  if (!isPlainRecord(raw)) {
    diagnostics.push(`${where} 不是对象，已跳过。`)
    return null
  }

  // 页面路径与全局 PageId 只归 Host。显式声明这些字段是试图越过页面注册边界，不按普通未知
  // 元数据 strip：整条页面拒载并留下诊断，避免作者误以为声明已经生效。
  if ('path' in raw || 'pageId' in raw || 'globalId' in raw) {
    diagnostics.push(
      `${where} 不得声明 path / pageId / globalId；页面路径与全局 id 由 Host 派生，已跳过。`
    )
    return null
  }

  const id = parseRequiredText(raw.id, 'id', where, diagnostics)
  if (!id) return null
  if (!ModShellPageLocalIdPattern.test(id)) {
    diagnostics.push(`${where} 的 id「${id}」不是合法小写 slug，已跳过。`)
    return null
  }

  const itemWhere = `ui.pages[${id}]`
  const label = parseRequiredText(raw.label, 'label', itemWhere, diagnostics)
  if (!label) return null
  const renderer = parseRenderer(raw.renderer, itemWhere, diagnostics, gate)
  if (!renderer) return null

  return {
    id,
    label,
    iconId: toOptional(parseOptionalText(raw.iconId)),
    order: parseOrder(raw.order),
    showInSidebar: raw.showInSidebar !== false,
    renderer,
  }
}

/**
 * 工具卡：`toolName` 是它的身份（不走 `id`）。
 *
 * 工具卡不进三轴注册表，也没有 `order` / `when` —— 它的显示位置由消息流里那次工具调用决定，
 * 可见性同理。给它加排序位或可见性条件是把「卡片在哪出现」的权力从会话记录挪给 manifest。
 * 渲染档限 T1/T2（10.11 判决4）：**与信任级无关的结构性不放行**——工具卡长在消息流里，
 * 一个 mod 的原生件崩在那里等于把会话正文变成它的调试现场；想要原生 UI 走面板或槽位。
 */
function parseToolCardItem(
  raw: unknown,
  index: number,
  diagnostics: string[]
): Nullable<ModShellToolCardItemDraft> {
  const where = `ui.toolCards[${index}]`
  if (!isPlainRecord(raw)) {
    diagnostics.push(`${where} 不是对象，已跳过。`)
    return null
  }
  const toolName = parseRequiredText(raw.toolName, 'toolName', where, diagnostics)
  if (!toolName) return null
  const renderer = parseRenderer(raw.renderer, `ui.toolCards[${toolName}]`, diagnostics, null)
  if (!renderer) return null

  return { toolName, renderer }
}

/**
 * `ui.slots` —— **具名可替换槽位**（10.5）。形状是 `{ <slotId>: <t3 渲染档> }`。
 *
 * 三条判定，全部拒载 + 诊断（拒载优先于静默降级）：
 *  ① **槽位 id 必须在封闭清单内**：清单外的名字不是「暂不支持」，是「这一格永远不对外」；
 *  ② **档位必须是 t3**：T1 拿不到宿主 props，T2 在 iframe 里换不掉内置件——槽位天然是原生档；
 *  ③ **信任级门**：与 t3 渲染档同一道门（`parseRenderer` 内），不给槽位第二套信任语义。
 *
 * 单槽位单 owner 的**跨 mod** 冲突不在这里判：JSON 对象内不可能重复键，冲突只会发生在两个 mod
 * 之间，那要看全量激活表，属渲染侧物化层（`materializeModSlotContributions`）。
 */
function parseSlots(
  rawUi: Record<string, unknown>,
  gate: ModShellNativeGate,
  diagnostics: string[]
): ModShellSlotItemDraft[] {
  const rawSlots = rawUi.slots
  if (rawSlots === undefined || rawSlots === null) return []
  if (!isPlainRecord(rawSlots)) {
    diagnostics.push('ui.slots 不是对象，已按空处理。')
    return []
  }

  const slots: ModShellSlotItemDraft[] = []
  for (const [slotId, rawRenderer] of Object.entries(rawSlots)) {
    const where = `ui.slots[${slotId}]`
    if (!(ModShellSlotIds as readonly string[]).includes(slotId)) {
      diagnostics.push(
        `${where} 的槽位 id 不在封闭清单 ${ModShellSlotIds.join(' / ')} 内，已跳过。`
      )
      continue
    }
    const renderer = parseRenderer(rawRenderer, where, diagnostics, gate)
    if (!renderer) continue
    if (renderer.tier !== 't3') {
      diagnostics.push(`${where} 的槽位替换件必须是 t3 原生档（当前 ${renderer.tier}），已跳过。`)
      continue
    }
    slots.push({ slotId: slotId as ModShellSlotId, module: renderer.module })
  }
  return slots
}

function parseAxis<TItem>(
  rawUi: Record<string, unknown>,
  axis: string,
  parseItem: (raw: unknown, index: number, diagnostics: string[]) => Nullable<TItem>,
  getKey: (item: TItem) => string,
  diagnostics: string[]
): TItem[] {
  const rawItems = rawUi[axis]
  if (rawItems === undefined || rawItems === null) return []
  if (!Array.isArray(rawItems)) {
    diagnostics.push(`ui.${axis} 不是数组，已按空处理。`)
    return []
  }

  const seenIds = new Set<string>()
  const items: TItem[] = []
  rawItems.forEach((rawItem, index) => {
    const item = parseItem(rawItem, index, diagnostics)
    if (!item) return
    const key = getKey(item)
    if (seenIds.has(key)) {
      // 后者胜会让用户看到的界面取决于声明顺序——先到先得 + 诊断，可复现。
      diagnostics.push(`ui.${axis} 的 id「${key}」重复，已保留首个。`)
      return
    }
    seenIds.add(key)
    items.push(item)
  })
  return items
}

const byId = (item: { id: string }): string => item.id

/**
 * 从 manifest 的 `ui` 节解析壳 UI 贡献（三轴 + 页面 + 工具卡 + 槽位）。
 *
 * 入参是**原始未校验**的 `ui` 值（loader 从不碰它）；返回 `declaration: null` 表示这个 mod
 * 没有壳 UI 贡献——与「解析失败」不做区分是刻意的：从用户视角两者都是「界面上看不到这个 mod」，
 * 差别只在诊断里，而诊断有 mod 注册表页兜着（同 `parseModUiSettings` 的判决）。
 */
export function parseModShellContributions(
  rawUiSection: unknown,
  options: ModShellParseOptions
): ModShellContributionsParseResult {
  const diagnostics: string[] = []
  if (rawUiSection === undefined || rawUiSection === null) return { declaration: null, diagnostics }
  if (!isPlainRecord(rawUiSection)) {
    diagnostics.push('manifest 的 ui 节不是对象，已忽略其壳 UI 贡献声明。')
    return { declaration: null, diagnostics }
  }

  const gate: ModShellNativeGate = {
    allowed: isModShellNativeTierTrusted(options.trust),
    trust: options.trust,
  }
  const dock = parseAxis(
    rawUiSection,
    'dock',
    (raw, index, itemDiagnostics) => parseDockItem(raw, index, gate, itemDiagnostics),
    byId,
    diagnostics
  )
  const actions = parseAxis(
    rawUiSection,
    'actions',
    (raw, index, itemDiagnostics) => parseActionItem(raw, index, gate, itemDiagnostics),
    byId,
    diagnostics
  )
  const sidePanels = parseAxis(
    rawUiSection,
    'sidePanels',
    (raw, index, itemDiagnostics) => parseSidePanelItem(raw, index, gate, itemDiagnostics),
    byId,
    diagnostics
  )
  const pages = parseAxis(
    rawUiSection,
    'pages',
    (raw, index, itemDiagnostics) => parsePageItem(raw, index, gate, itemDiagnostics),
    byId,
    diagnostics
  )
  const toolCards = parseAxis(
    rawUiSection,
    'toolCards',
    parseToolCardItem,
    (item) => item.toolName,
    diagnostics
  )
  const slots = parseSlots(rawUiSection, gate, diagnostics)

  if (
    dock.length === 0 &&
    actions.length === 0 &&
    sidePanels.length === 0 &&
    pages.length === 0 &&
    toolCards.length === 0 &&
    slots.length === 0
  )
    return { declaration: null, diagnostics }
  return { declaration: { dock, actions, sidePanels, pages, toolCards, slots }, diagnostics }
}
