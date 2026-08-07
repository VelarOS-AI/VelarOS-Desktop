/**
 * mod 声明式设置 DSL —— **产品壳自有契约**（蓝图 §3.5 的 2026-07-29 实施细则修订第 1 条）。
 *
 * 边界（为什么这份文件住 `@velaros/ipc` 而不是 kernel / agent 协议包）：
 *  - mod 在 `velaros.mod.json` 的 **`ui` 节**下声明 `ui.settings`；`ui` 节对 Kernel 与 Agent
 *    主干**不透明**（§8.3「各 owner 只读各节」），它们只做分节信封校验，绝不解释 payload。
 *  - 「字段怎么渲染」是壳的产品语义，塞进通用协议就是把 UI 语义灌回内核。因此 **schema 由壳
 *    定义与解析**：zod 解析器住主进程 `main/kernel/ModUiSettings.ts`，本文件只放解析结果的
 *    形状——它跨的是 Desktop 自己的 main↔renderer IPC，不是 mod 生态的通用协议。
 *  - 渲染档：本 DSL 即 §十 10.1 的 **T1 档**（mod 零渲染代码，只交数据），对任何信任级开放。
 *    T2 沙箱 HTML / T3 原生 React 是另外两档，不在本契约内。
 *
 * i18n：v1 的 `label` / `description` / 选项 `label` 一律是**字面量**，不是 MessageKey——
 * 运行时 locale 合并链按蓝图 §3.8 随 M5 落地（M2 建 merge 链会连续三里程碑零消费者）。
 * 壳侧自有文案（分区标题、来源标注等）仍走编译期 MessageKey。
 */

/** v1 字段类型闭集。新增类型 = 官方演进（壳 API 版本 + `engines.shell`），不是 mod 能力。 */
export type ModSettingsFieldType = 'toggle' | 'select' | 'text' | 'number'

/** 落盘值的闭集：三种原语。对象/数组不进 v1——它们没有对应的声明式控件。 */
export type ModSettingValue = boolean | string | number

export interface ModSettingsSelectOption {
  value: string
  label: string
  description?: string
}

interface ModSettingsFieldBase {
  /** 该 mod 命名空间内唯一；落盘键即 `mods.<modId>.<key>`。 */
  key: string
  label: string
  description?: string
}

export interface ModSettingsToggleField extends ModSettingsFieldBase {
  type: 'toggle'
  default: boolean
}

export interface ModSettingsSelectField extends ModSettingsFieldBase {
  type: 'select'
  default: string
  options: readonly ModSettingsSelectOption[]
}

export interface ModSettingsTextField extends ModSettingsFieldBase {
  type: 'text'
  default: string
  placeholder?: string
  maxLength?: number
}

export interface ModSettingsNumberField extends ModSettingsFieldBase {
  type: 'number'
  default: number
  min?: number
  max?: number
  step?: number
}

export type ModSettingsField =
  | ModSettingsToggleField
  | ModSettingsSelectField
  | ModSettingsTextField
  | ModSettingsNumberField

/**
 * mod 设置可以落进哪些功能领域区（闭集）。
 *
 * 蓝图 §3.5 C6：用户视图按**功能领域**组织，不给普通用户强加 mod 心智——所以 mod 只能
 * 提「领域提示」，不能自建分区。声明缺省 / 不认识的领域一律回落 `extensions`（扩展区）。
 * 有意排除 `plugins`（云端资格门控）、`tools` / `mods`（开发者调试视图）。
 *
 * `skills` / `agents` 也已摘掉（§13 判决）：两个独立面板退役后它们不再有可见落点，
 * 声明这两个 domain 的分区会掉进一个渲染不出来的领域。闭集外的 domain 走解析器既有的
 * 「回落 `extensions` + 留诊断」通道，因此这是纯收窄，不需要新机制。
 */
export const ModSettingsDomains = [
  'preferences',
  'system',
  'permissions',
  'model',
  'memory',
  'connectors',
  'extensions',
] as const

export type ModSettingsDomain = (typeof ModSettingsDomains)[number]

/** mod 自建 tab 的 id 形状：`mod.<modId>`，与产品静态闭集物理隔开。 */
export type ModOwnedSettingsTabId = `mod.${string}`

/** 拼 mod 自建 tab 的 id。渲染层与校验只认这一条构造，不各自拼字符串。 */
export function buildModOwnedSettingsTabId(modId: string): ModOwnedSettingsTabId {
  return `mod.${modId}`
}

/** 是不是 mod 自建 tab 的 id。 */
export function isModOwnedSettingsTabId(value: string): value is ModOwnedSettingsTabId {
  return value.startsWith('mod.') && value.length > 'mod.'.length
}

/** mod 设置回落的默认领域（声明没给 / 给了不认识的值）。 */
export const DefaultModSettingsDomain: ModSettingsDomain = 'extensions'

export interface ModSettingsGroup {
  /** 该 mod 内唯一；与 modId 拼成注册表贡献 id。 */
  id: string
  title: string
  description?: string
  /** 归入哪个功能领域区；解析期已归一到闭集内。 */
  domain: ModSettingsDomain
  /**
   * 作者是否**显式**声明了合法 `domain`（回落值不算）。
   *
   * mod 的设置默认只出现在 Mods 页它自己名下——「一个 mod 的注册集中到一起」。声明了领域
   * 才**额外**在那个功能 tab 出现一份（一投影 + 可选二投影）。没有这一位就分不清「作者要求
   * 进记忆页」和「作者什么也没说、被回落成了扩展页」，结果是每个 mod 都不请自来。
   */
  domainDeclared: boolean
  /**
   * 这个分组要不要**自己占一个设置 tab**。
   *
   * 声明 `"ownTab": true` 时，分组落进 `mod.<modId>` 这个运行期 tab（标签取 mod 的展示名），
   * 而不是任何功能领域。tab id 带 `mod.` 前缀是为了与产品自有的静态闭集物理隔开——
   * mod 永远撞不掉 `system` / `memory` 这些格子。
   *
   * 与 {@link ModSettingsGroup.domainDeclared} 是两条独立的路：一个 mod 可以既开自己的 tab，
   * 又把某个分组投影进功能领域。
   */
  ownTab: boolean
  /** 同领域内的排序位；解析期已补默认值。 */
  order: number
  fields: readonly ModSettingsField[]
}

/** 一个 mod 的 `ui.settings` 解析结果。 */
export interface ModSettingsDeclaration {
  groups: readonly ModSettingsGroup[]
}

/** 一个 mod 的落盘值分片：`mods.<modId>` 下的键值对。 */
export type ModSettingsValueShard = Readonly<Record<string, unknown>>

/**
 * 全量分片视图：`mods.<modId>.<key>`。
 *
 * 值刻意是 `unknown` 而非 {@link ModSettingValue}：停用 / 卸载后的值按蓝图 §3.7 走
 * **orphaned-but-preserved**，字段声明消失或类型改变都**不得销毁原值**，因此持久层原样保真，
 * 类型归一只发生在渲染取值那一刻（见 renderer 的 `resolveModSettingValue`）。
 */
export type ModSettingsValuesByMod = Readonly<Record<string, ModSettingsValueShard>>

export interface ModSettingsPatchRequest {
  modId: string
  /** 只合并进该 mod 的分片；其余 mod 的分片一字不动。 */
  values: Readonly<Record<string, ModSettingValue>>
}
