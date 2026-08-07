import { z } from 'zod'

import {
  DefaultModSettingsDomain,
  type ModSettingsDeclaration,
  ModSettingsDomains,
  type ModSettingsField,
  type ModSettingsGroup,
} from '@velaros/ipc'

/**
 * `velaros.mod.json` 的 **`ui.settings`** 解析器 —— 产品壳自有，kernel / agent 不参与。
 *
 * 蓝图 §3.5 修订第 1 条：设置是「要索引 / 展示」的东西，按裁决 9 判据走**声明贡献点**；
 * 但**字段怎么渲染是壳的产品语义**，塞进通用协议就是把 UI 语义灌回内核。所以 mod loader
 * 把 `ui` 节当不透明信封原样放行（`VelarosModEnvelopeSchema` 里它是 `z.unknown()`），
 * 由本文件——壳的一部分——独家解释。
 *
 * 宽容解析铁律（ForgivingSchema 式：**形态宽容、语义零宽容**）：
 *  - 形态宽容：整个 `ui` 不是对象、`settings` 不是对象、`groups` 不是数组 → 静默降级成
 *    「没有设置」，绝不把整个 mod 拒载；未知的多余键一律 strip 不 strict 报错。
 *  - 逐条隔离：一个坏分组 / 一个坏字段只丢它自己，同批的好分组照常物化。
 *  - 语义零宽容：缺 `key`、类型不在闭集、select 没有可选项 —— 这些**没有正确的猜法**，
 *    丢弃 + 留可读诊断，绝不猜一个默认值蒙混过去（那会让 mod 作者永远发现不了拼写错误）。
 *  - 诊断进设置页的 mod 注册表（高级视图），不静默吞。
 *
 * 渲染档：本 DSL 即 §十 10.1 的 **T1 档**（mod 零渲染代码），对任何信任级开放。
 */

export interface ModUiSettingsParseResult {
  declaration: Nullable<ModSettingsDeclaration>
  /** 可读诊断正文；进 pack 描述符的 `reasons`，在 mod 注册表页显示。 */
  diagnostics: readonly string[]
}

const DefaultGroupOrder = 1000

/** 领域闭集守卫：不认识的领域回落「扩展」区，并留诊断（mod 作者据此改回闭集内的值）。 */
const ModSettingsDomainSet: ReadonlySet<string> = new Set(ModSettingsDomains)

const SelectOptionSchema = z.object({
  value: z.string().min(1),
  label: z.string().min(1),
  description: z.string().optional(),
})

/**
 * 字段基座：`key` / `label` 是语义必需项，缺了没有正确的猜法。
 *
 * `type` 不在这里判别——判别联合放在下面按 type 分支，好让「未知 type」有专门的诊断，
 * 而不是被 zod 折成一句看不懂的 union 报错。
 */
const FieldBaseSchema = z.object({
  key: z.string().trim().min(1),
  label: z.string().trim().min(1),
  description: z.string().trim().optional(),
})

const ToggleFieldSchema = FieldBaseSchema.extend({
  type: z.literal('toggle'),
  // 缺省即 false：布尔字段的「没说」有唯一正确解，属形态宽容而非语义猜测。
  default: z.boolean().default(false),
})

const SelectFieldSchema = FieldBaseSchema.extend({
  type: z.literal('select'),
  default: z.string().optional(),
  options: z.array(SelectOptionSchema).min(1),
})

const TextFieldSchema = FieldBaseSchema.extend({
  type: z.literal('text'),
  default: z.string().default(''),
  placeholder: z.string().optional(),
  maxLength: z.number().int().positive().optional(),
})

const NumberFieldSchema = FieldBaseSchema.extend({
  type: z.literal('number'),
  default: z.number().finite().optional(),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  step: z.number().finite().positive().optional(),
})

function describeIssue(error: unknown): string {
  if (error instanceof z.ZodError) return error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('；')
  return error instanceof Error ? error.message : String(error)
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 解析一个字段；失败返回 null 并把可读原因写进 diagnostics。 */
function parseField(
  raw: unknown,
  groupId: string,
  index: number,
  diagnostics: string[]
): Nullable<ModSettingsField> {
  const where = `ui.settings.groups[${groupId}].fields[${index}]`
  if (!isPlainRecord(raw)) {
    diagnostics.push(`${where} 不是对象，已跳过。`)
    return null
  }
  // `$` 开头是宿主在同一个分片里的保留命名空间（贡献级停用位等）。让 mod 声明同名字段会让
  // 用户在设置页拨到宿主的内部状态上——语义零宽容，当场拒绝并说清原因。
  if (typeof raw.key === 'string' && raw.key.trim().startsWith('$')) {
    diagnostics.push(`${where} 的 key「${raw.key}」用了宿主保留前缀「$」，已跳过。`)
    return null
  }

  const type = raw.type
  try {
    switch (type) {
      case 'toggle':
        return ToggleFieldSchema.parse(raw)
      case 'select': {
        const parsed = SelectFieldSchema.parse(raw)
        const values = parsed.options.map((option) => option.value)
        // 语义零宽容里唯一的例外：default 指向不存在的选项时回落首个选项。
        // 「哪个是第一个」在声明里有唯一答案，且不回落就等于渲染出一个空选择框。
        const fallback = values[0] as string
        if (parsed.default !== undefined && !values.includes(parsed.default)) {
          diagnostics.push(
            `${where} 的 default「${parsed.default}」不在 options 内，已回落首个选项「${fallback}」。`
          )
        }
        return {
          ...parsed,
          default:
            parsed.default !== undefined && values.includes(parsed.default)
              ? parsed.default
              : fallback,
        }
      }
      case 'text':
        return TextFieldSchema.parse(raw)
      case 'number': {
        const parsed = NumberFieldSchema.parse(raw)
        if (
          parsed.min !== undefined
          && parsed.max !== undefined
          && parsed.min > parsed.max
        ) {
          diagnostics.push(`${where} 的 min 大于 max，已跳过。`)
          return null
        }
        // 缺 default 时用区间下界兜底；区间也没给就用 0——两者都不涉及语义猜测。
        const fallbackDefault = parsed.min ?? 0
        const resolved = parsed.default ?? fallbackDefault
        const clamped = Math.min(
          Math.max(resolved, parsed.min ?? resolved),
          parsed.max ?? resolved
        )
        if (clamped !== resolved) {
          diagnostics.push(`${where} 的 default 超出 min/max，已钳制为 ${clamped}。`)
        }
        return { ...parsed, default: clamped }
      }
      default:
        diagnostics.push(
          `${where} 的 type「${String(type)}」不在闭集 toggle|select|text|number 内，已跳过。`
        )
        return null
    }
  } catch (error) {
    diagnostics.push(`${where} 解析失败，已跳过：${describeIssue(error)}`)
    return null
  }
}

/** 解析一个分组；无有效字段的分组不物化（空分区在设置页是噪音）。 */
function parseGroup(
  raw: unknown,
  index: number,
  diagnostics: string[]
): Nullable<ModSettingsGroup> {
  if (!isPlainRecord(raw)) {
    diagnostics.push(`ui.settings.groups[${index}] 不是对象，已跳过。`)
    return null
  }
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  if (id.length === 0) {
    diagnostics.push(`ui.settings.groups[${index}] 缺少 id，已跳过。`)
    return null
  }
  const title = typeof raw.title === 'string' ? raw.title.trim() : ''
  if (title.length === 0) {
    diagnostics.push(`ui.settings.groups[${id}] 缺少 title，已跳过。`)
    return null
  }

  const declaredDomain = typeof raw.domain === 'string' ? raw.domain.trim() : ''
  if (declaredDomain.length > 0 && !ModSettingsDomainSet.has(declaredDomain)) {
    diagnostics.push(
      `ui.settings.groups[${id}] 的 domain「${declaredDomain}」不在闭集内，已归入「${DefaultModSettingsDomain}」。`
    )
  }
  const domainDeclared = ModSettingsDomainSet.has(declaredDomain)
  const domain = domainDeclared
    ? (declaredDomain as ModSettingsGroup['domain'])
    : DefaultModSettingsDomain

  const rawFields = Array.isArray(raw.fields) ? raw.fields : []
  if (!Array.isArray(raw.fields)) {
    diagnostics.push(`ui.settings.groups[${id}] 的 fields 不是数组，已按空处理。`)
  }

  const seenKeys = new Set<string>()
  const fields: ModSettingsField[] = []
  rawFields.forEach((rawField, fieldIndex) => {
    const field = parseField(rawField, id, fieldIndex, diagnostics)
    if (!field) return
    if (seenKeys.has(field.key)) {
      // 后者胜会让「用户改的是哪一格」取决于声明顺序——先到先得 + 诊断，可复现。
      diagnostics.push(`ui.settings.groups[${id}] 的字段 key「${field.key}」重复，已保留首个。`)
      return
    }
    seenKeys.add(field.key)
    fields.push(field)
  })

  if (fields.length === 0) {
    diagnostics.push(`ui.settings.groups[${id}] 没有任何有效字段，已跳过。`)
    return null
  }

  const order =
    typeof raw.order === 'number' && Number.isFinite(raw.order) ? raw.order : DefaultGroupOrder
  return {
    id,
    title,
    ...(typeof raw.description === 'string' && raw.description.trim().length > 0
      ? { description: raw.description.trim() }
      : {}),
    domain,
    // `ownTab: true` = 这个分组自己占一个 tab（落 `mod.<modId>`），不进任何功能领域。
    ownTab: raw.ownTab === true,
    // 「作者有没有点名领域」这个事实必须活到渲染层：mod 的设置默认只在 Mods 页它自己名下，
    // **显式声明合法 domain 才额外**在那个功能 tab 出现一份。回落值会把这个事实抹掉，
    // 于是每个 mod 都会不请自来地挤进「扩展」页。
    domainDeclared,
    order,
    fields,
  }
}

/**
 * 从 manifest 的 `ui` 节解析设置声明。
 *
 * 入参是**原始未校验**的 `ui` 值（loader 从不碰它）；返回 `declaration: null` 表示这个 mod
 * 没有设置区——注意这与「解析失败」不做区分是刻意的：从用户视角，两者都是「设置页里看不到
 * 这个 mod」，差别只在诊断里，而诊断有 mod 注册表页兜着。
 */
export function parseModUiSettings(rawUiSection: unknown): ModUiSettingsParseResult {
  const diagnostics: string[] = []
  if (rawUiSection === undefined || rawUiSection === null) return { declaration: null, diagnostics }
  if (!isPlainRecord(rawUiSection)) {
    diagnostics.push('manifest 的 ui 节不是对象，已忽略其设置声明。')
    return { declaration: null, diagnostics }
  }
  const settings = rawUiSection.settings
  if (settings === undefined || settings === null) return { declaration: null, diagnostics }
  if (!isPlainRecord(settings)) {
    diagnostics.push('ui.settings 不是对象，已忽略。')
    return { declaration: null, diagnostics }
  }
  if (!Array.isArray(settings.groups)) {
    diagnostics.push('ui.settings.groups 不是数组，已忽略。')
    return { declaration: null, diagnostics }
  }

  const seenGroupIds = new Set<string>()
  const groups: ModSettingsGroup[] = []
  settings.groups.forEach((rawGroup, index) => {
    const group = parseGroup(rawGroup, index, diagnostics)
    if (!group) return
    if (seenGroupIds.has(group.id)) {
      diagnostics.push(`ui.settings 的分组 id「${group.id}」重复，已保留首个。`)
      return
    }
    seenGroupIds.add(group.id)
    groups.push(group)
  })

  if (groups.length === 0) return { declaration: null, diagnostics }
  return { declaration: { groups }, diagnostics }
}
