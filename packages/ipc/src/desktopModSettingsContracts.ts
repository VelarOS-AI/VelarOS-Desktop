/**
 * 官方 Mod 的设置存储与自建设置页签。
 *
 * 值落在配置的 `mods.<modId>.<key>`，经 `Config_GetModSettings` / `Config_PatchModSettings` 读写，
 * 各 Mod 的设置分区自己解析自己的字段。旧的声明式设置 DSL 随 Mod 宿主一起删除，Mod 体系
 * 重新设计时再定。
 */

/** 落盘值的闭集：三种原语。 */
export type ModSettingValue = boolean | string | number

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

/**
 * 全量分片视图：`mods.<modId>.<key>`。
 *
 * 值刻意是 `unknown` 而非 {@link ModSettingValue}：字段改名或改类型都不得销毁原值，持久层原样
 * 保真，类型归一由读取它的设置分区在取值那一刻做。
 */
export type ModSettingsValuesByMod = Readonly<Record<string, Readonly<Record<string, unknown>>>>

export interface ModSettingsPatchRequest {
  modId: string
  /** 只合并进该 mod 的分片；其余 mod 的分片一字不动。 */
  values: Readonly<Record<string, ModSettingValue>>
}
