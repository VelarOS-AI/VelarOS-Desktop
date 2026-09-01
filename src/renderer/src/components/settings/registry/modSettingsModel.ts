import type {
  ModSettingsField,
  ModSettingsGroup,
  ModSettingsValueShard,
  ModSettingValue,
  SystemModOverview,
  SystemModPackDescriptor,
} from '@velaros/ipc'

import type { SettingsContribution } from './settingsContributionRegistry'

/**
 * mod 设置的纯模型层：**声明 × 落盘值 → 可渲染取值**，零 React。
 *
 * 拆出来的理由和 `settingsContributionRegistry` 一样——注册表与取值语义是构造级探针要断言的
 * 东西，不该被组件图绑架。
 */

/** 一条待物化的 mod 设置分区：分组声明 + 它属于谁。 */
interface ModSettingsGroupBinding {
  modId: string
  modName: string
  group: ModSettingsGroup
}

/** 激活态：只有这两态的 mod 会渲染设置区（蓝图 §3.5 修订第 2 条「装了才出现」）。 */
function isActivePack(pack: SystemModPackDescriptor): boolean {
  return pack.enabled && (pack.status === 'active' || pack.status === 'partial')
}

/**
 * 用主进程 Mod 激活报告裁剪所有带来源标记的设置贡献。
 *
 * 官方编译期 Mod 与外部 Mod 在注册表里都只靠 Mod 来源标记表明归属，因此这里不认识任何具体
 * Mod。快照未到时只保留 Host 自有分区；停用、拒载或启用但未成功激活的 Mod 都没有界面残留。
 */
export function filterActiveModSettingsContributions(
  contributions: readonly SettingsContribution[],
  overview: Nullable<SystemModOverview>
): readonly SettingsContribution[] {
  const activeModIds = new Set(
    [...(overview?.packs ?? []), ...(overview?.bundled ?? [])]
      .filter(isActivePack)
      .map((pack) => pack.id)
  )

  return contributions.filter(
    (contribution) =>
      contribution.source?.kind !== 'mod' || activeModIds.has(contribution.source.modId)
  )
}

/**
 * 从 mod 总览里收集设置分区。
 *
 * 四条不变式：
 *  ① **激活态感知**：非 active/partial 的 pack 一律不出分区。主进程已经在 `status` 不对时
 *     把 `settings` 置 null，这里再判一次是把「装了才出现」写死在两侧，任一侧改坏都不会漏。
 *  ② **停用不清值**：这里只影响「渲染什么」，从不触碰 `mods.<modId>.*` 的落盘值——
 *     看不见 ≠ 被删掉（§3.7 orphaned-but-preserved）。
 *  ③ 随包内置轴 mod（`bundled`）不参与：它的贡献 Desktop 早已直连消费，没有声明式设置。
 *  ④ **`scope` 决定投影面**：`'all'` 是 Mods 页（一个 mod 的注册集中在它自己名下，全收），
 *     `'settings-page'` 是设置页（只收显式点名了领域、或声明要自己开一格的那些）。
 *     同一份数据、同一个渲染组件、两个挂载点——**不是**两套注册机制。
 */
export function collectModSettingsGroupBindings(
  overview: Nullable<SystemModOverview>,
  scope: 'all' | 'settings-page' = 'all'
): readonly ModSettingsGroupBinding[] {
  if (!overview) return []
  const bindings: ModSettingsGroupBinding[] = []
  for (const pack of overview.packs) {
    if (!isActivePack(pack)) continue
    const groups = pack.settings?.groups
    if (!groups) continue
    for (const group of groups) {
      if (scope === 'settings-page' && !group.domainDeclared && !group.ownTab) continue
      bindings.push({
        modId: pack.id,
        modName: pack.displayName || pack.id,
        group,
      })
    }
  }
  return bindings
}

/** 该 mod 是否有可跳转的设置区（mod 注册表页的「打开设置」按钮据此显隐）。 */
export function hasModSettingsGroups(pack: SystemModPackDescriptor): boolean {
  return isActivePack(pack) && (pack.settings?.groups.length ?? 0) > 0
}

function clampNumber(value: number, field: { min?: number; max?: number }): number {
  const lowerBounded = field.min === undefined ? value : Math.max(value, field.min)
  return field.max === undefined ? lowerBounded : Math.min(lowerBounded, field.max)
}

/**
 * 把磁盘上的原始值折成该字段能渲染的值 —— **宽容解析的读取侧**。
 *
 * 为什么读取侧要这么宽：`mods.<modId>.*` 的持久层刻意存 `unknown` 原值（孤儿保全），
 * 所以这里必然会遇到「上个版本是 toggle，这个版本改成了 select」之类的陈旧值。铁律是
 * **钳制不拒绝**：能救则救（数字字符串转数字、越界钳到区间内），救不了就回落声明的 default，
 * **绝不抛错**——一个坏值不许把整个设置页 brick 掉。原值留在磁盘上，等用户改或迁移器处置。
 */
export function resolveModSettingValue(field: ModSettingsField, raw: unknown): ModSettingValue {
  switch (field.type) {
    case 'toggle':
      if (typeof raw === 'boolean') return raw
      // 'true'/'false'/1/0 是最常见的跨版本走样，救得回来就别丢用户的选择。
      if (raw === 'true' || raw === 1) return true
      if (raw === 'false' || raw === 0) return false
      return field.default
    case 'select': {
      const values = field.options.map((option) => option.value)
      if (typeof raw === 'string' && values.includes(raw)) return raw
      return field.default
    }
    case 'text': {
      if (typeof raw === 'string')
        return field.maxLength === undefined ? raw : raw.slice(0, field.maxLength)
      if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw)
      return field.default
    }
    case 'number': {
      const parsed =
        typeof raw === 'number'
          ? raw
          : typeof raw === 'string' && raw.trim().length > 0
            ? Number(raw)
            : Number.NaN
      if (!Number.isFinite(parsed)) return field.default
      return clampNumber(parsed, field)
    }
  }
}

/** 一个分组的当前取值（键 → 归一后的值），供渲染层直接铺控件。 */
export function resolveModSettingsGroupValues(
  group: ModSettingsGroup,
  shard: LooseOptional<ModSettingsValueShard>
): Readonly<Record<string, ModSettingValue>> {
  const values: Record<string, ModSettingValue> = {}
  for (const field of group.fields) {
    values[field.key] = resolveModSettingValue(field, shard?.[field.key])
  }
  return values
}
