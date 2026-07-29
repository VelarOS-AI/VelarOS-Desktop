import { toOptional } from '@velaros-ai/core'
import { z } from 'zod'

import {
  type ModShellActionItem,
  type ModShellCommand,
  ModShellCommandKinds,
  type ModShellContributionDeclaration,
  type ModShellDockItem,
  type ModShellSidePanelItem,
  type ModShellSidePanelRenderer,
  type ModShellWhenCondition,
} from '@velaros/ipc'

/**
 * `velaros.mod.json` 的 **`ui.dock` / `ui.actions` / `ui.sidePanels`** 解析器 —— 产品壳自有，
 * kernel / agent 不参与（蓝图 §十 10.3）。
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
 * 安全落点：解析器**只产出声明式意图**（四条闭集），永远不产出壳自身的 `builtin-callback`
 * 回调位，也不产出渲染节点——渲染档只留描述符（T1/T2/T3），谁能进渲染树由渲染侧的信任级门决定。
 */

export interface ModShellContributionsParseResult {
  declaration: Nullable<ModShellContributionDeclaration>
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

const InvokeCapabilityCommandSchema = z.object({
  kind: z.literal('invoke-capability'),
  capabilityId: z.string().trim().min(1),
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
  if (error instanceof z.ZodError) return error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('；')
  return error instanceof Error ? error.message : String(error)
}

/** 解析命令；失败返回 null 并留诊断（命令是贡献的存在理由，没有它这条贡献就是死按钮）。 */
function parseCommand(
  raw: unknown,
  where: string,
  diagnostics: string[]
): Nullable<ModShellCommand> {
  if (!isPlainRecord(raw)) {
    diagnostics.push(`${where} 的 command 不是对象，已跳过该项。`)
    return null
  }
  const kind = raw.kind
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

function parseWhen(raw: unknown, where: string, diagnostics: string[]): Nullable<ModShellWhenCondition> {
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
  diagnostics: string[]
): Nullable<ModShellDockItem> {
  const parsed = parseItemBase(raw, 'dock', index, diagnostics)
  if (!parsed) return null

  const label = parseRequiredText(parsed.record.label, 'label', parsed.where, diagnostics)
  if (!label) return null
  const command = parseCommand(parsed.record.command, parsed.where, diagnostics)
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
  diagnostics: string[]
): Nullable<ModShellActionItem> {
  const parsed = parseItemBase(raw, 'actions', index, diagnostics)
  if (!parsed) return null

  // tooltip 是图标按钮唯一的可读身份（按钮上没有文字），缺了就是一个无障碍黑洞。
  const tooltip = parseRequiredText(parsed.record.tooltip, 'tooltip', parsed.where, diagnostics)
  if (!tooltip) return null
  const command = parseCommand(parsed.record.command, parsed.where, diagnostics)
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

/** 解析渲染档；档位缺席 / 不在闭集 / 载荷缺失 一律丢弃该面板（没有正确的猜法）。 */
function parseSidePanelRenderer(
  raw: unknown,
  where: string,
  diagnostics: string[]
): Nullable<ModShellSidePanelRenderer> {
  if (!isPlainRecord(raw)) {
    diagnostics.push(`${where} 缺少 renderer（渲染档），已跳过该面板。`)
    return null
  }
  switch (raw.tier) {
    case 't1':
      if (raw.card === undefined) {
        diagnostics.push(`${where} 的 t1 渲染档缺少 card 载荷，已跳过该面板。`)
        return null
      }
      return { tier: 't1', card: raw.card }
    case 't2': {
      const html = parseOptionalText(raw.html)
      if (!html) {
        diagnostics.push(`${where} 的 t2 渲染档缺少 html 载荷，已跳过该面板。`)
        return null
      }
      return { tier: 't2', html }
    }
    case 't3': {
      const moduleId = parseOptionalText(raw.moduleId)
      if (!moduleId) {
        diagnostics.push(`${where} 的 t3 渲染档缺少 moduleId，已跳过该面板。`)
        return null
      }
      return { tier: 't3', moduleId, exportName: toOptional(parseOptionalText(raw.exportName)) }
    }
    default:
      diagnostics.push(
        `${where} 的 renderer.tier「${String(raw.tier)}」不在闭集 t1|t2|t3 内，已跳过该面板。`
      )
      return null
  }
}

function parseSidePanelItem(
  raw: unknown,
  index: number,
  diagnostics: string[]
): Nullable<ModShellSidePanelItem> {
  const parsed = parseItemBase(raw, 'sidePanels', index, diagnostics)
  if (!parsed) return null

  const title = parseRequiredText(parsed.record.title, 'title', parsed.where, diagnostics)
  if (!title) return null
  const renderer = parseSidePanelRenderer(parsed.record.renderer, parsed.where, diagnostics)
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

function parseAxis<TItem extends { id: string }>(
  rawUi: Record<string, unknown>,
  axis: string,
  parseItem: (raw: unknown, index: number, diagnostics: string[]) => Nullable<TItem>,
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
    if (seenIds.has(item.id)) {
      // 后者胜会让用户看到的界面取决于声明顺序——先到先得 + 诊断，可复现。
      diagnostics.push(`ui.${axis} 的 id「${item.id}」重复，已保留首个。`)
      return
    }
    seenIds.add(item.id)
    items.push(item)
  })
  return items
}

/**
 * 从 manifest 的 `ui` 节解析三根壳轴。
 *
 * 入参是**原始未校验**的 `ui` 值（loader 从不碰它）；返回 `declaration: null` 表示这个 mod
 * 没有壳 UI 贡献——与「解析失败」不做区分是刻意的：从用户视角两者都是「界面上看不到这个 mod」，
 * 差别只在诊断里，而诊断有 mod 注册表页兜着（同 `parseModUiSettings` 的判决）。
 */
export function parseModShellContributions(rawUiSection: unknown): ModShellContributionsParseResult {
  const diagnostics: string[] = []
  if (rawUiSection === undefined || rawUiSection === null) return { declaration: null, diagnostics }
  if (!isPlainRecord(rawUiSection)) {
    diagnostics.push('manifest 的 ui 节不是对象，已忽略其壳 UI 贡献声明。')
    return { declaration: null, diagnostics }
  }

  const dock = parseAxis(rawUiSection, 'dock', parseDockItem, diagnostics)
  const actions = parseAxis(rawUiSection, 'actions', parseActionItem, diagnostics)
  const sidePanels = parseAxis(rawUiSection, 'sidePanels', parseSidePanelItem, diagnostics)

  if (dock.length === 0 && actions.length === 0 && sidePanels.length === 0) return { declaration: null, diagnostics }
  return { declaration: { dock, actions, sidePanels }, diagnostics }
}
