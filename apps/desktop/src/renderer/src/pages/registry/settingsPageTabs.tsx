import { isString } from '@velaros-ai/core'

// 只引注册表的**纯核心**（零组件、零 JSX）：本文件因此不把设置组件图拽进
// 路由/守卫这一侧的依赖树（App.tsx 与 onboarding 走 settingsRouteGuards 的既有接缝）。
import { isModOwnedSettingsTabId } from '@velaros/ipc'

import type {
  SettingsContribution,
  SettingsDomain,
} from '@components/settings/registry/settingsContributionRegistry'
import { buildSettingsContributionIndex } from '@components/settings/registry/settingsContributionRegistry'
import type { MessageKey } from '@/i18n'
import type { CloudFeatureAccessSnapshot } from '@/runtime/account/cloudAccountModel'

import {
  SettingsDomainOrder,
  SettingsDomainsAllowedEmpty,
  type SettingsFocusTarget,
  SettingsFocusTargetDefinitions,
  type SettingsTab,
  SettingsTabRouteDefinitions,
} from './settingsRouteContract'

/**
 * 设置页 tab 装配层。
 *
 * 曾经这里住着硬编码的 `SettingsTabRenderers`（`Record<SettingsTab, Renderer>` 穷举 map）；
 * 蓝图 §3.5 的 2026-07-29 实施细则修订第 3 条把它换成了**注册表收集**——builtin 分区与 mod
 * 贡献分区经同一个 `defineSettingsContribution` 出口注册（见 `@components/settings/registry`），
 * 本文件只负责把注册表折成「可见 tab + 该 tab 要渲染的分区序列」。
 *
 * 这里刻意**不再持有任何组件引用**：一个 tab 渲染 N 条分区，谁贡献的分区由注册表说了算。
 */

type ProviderCardRef = Parameters<
  SettingsContribution['render']
>[0]['providerCardRef']

export {
  DefaultSettingsTab,
  getSettingsTabForFocusTarget,
  resolveSettingsTabRoute,
  type SettingsFocusTarget,
  SettingsFocusTargetDefinitions,
  type SettingsTab,
  SettingsTabRouteDefinitions,
} from './settingsRouteContract'

export type SettingsTabRenderContext = Parameters<SettingsContribution['render']>[0]
export type {
  SettingsContribution,
  SettingsDomain,
} from '@components/settings/registry/settingsContributionRegistry'

export interface SettingsTabDefinition {
  value: SettingsDomain
  /** 产品自有 tab 的编译期文案键；mod 自建 tab 没有，走 {@link SettingsTabDefinition.label}。 */
  labelKey: Nullable<MessageKey>
  /** mod 自建 tab 的运行期字面量标签（取 mod 展示名）。 */
  label: Nullable<string>
  debugOnly: boolean
  /** 该 tab 下按注册顺序渲染的分区（builtin 与 mod 同构，逐条独立错误边界由页面兜）。 */
  contributions: readonly SettingsContribution[]
}

export interface SettingsFocusTargets {
  providerCardRef: ProviderCardRef
}

export interface SettingsTabVisibilityContext {
  debugFeaturesEnabled: boolean
  featureAccess: CloudFeatureAccessSnapshot
  /** 注册表索引：领域 → 分区序列。缺席即该领域当前零分区。 */
  contributionIndex: ReadonlyMap<SettingsDomain, readonly SettingsContribution[]>
}

/**
 * 把全部注册分区折成领域索引。
 *
 * 完整性校验（id 重复 / 未知领域 / 非豁免领域零分区）在这里 fail-fast，形状照抄
 * `pageRegistry.buildPageDefinitions` 的先例：装配错误当场炸，不留给用户去发现空白 tab。
 */
export function buildSettingsTabContributionIndex(
  contributions: readonly SettingsContribution[]
): ReadonlyMap<SettingsDomain, readonly SettingsContribution[]> {
  return buildSettingsContributionIndex(contributions, {
    domains: SettingsDomainOrder,
    domainsAllowedEmpty: SettingsDomainsAllowedEmpty,
  })
}

/**
 * 可见 tab = 调试档 × **是否有分区**。
 *
 * 第二条是 mod 化带来的门：一个领域没有任何分区就整格不出现。已重定向的旧 tab
 * （插件 / CLI / 技能）正是靠它从 tab 条上消失——它们的分区都搬进「扩展」聚合页了。
 *
 * 云端资格这里不判，别处也不判了：插件市场曾有一道 `pluginMarketplace` 计划门（先挂 tab 可见性、
 * 后挪进分区自渲染）。软件完全免费之后该门恒开，已整条删除——插件市场对所有人可见。
 */
export function getVisibleSettingsTabDefinitions(
  context: SettingsTabVisibilityContext
): readonly SettingsTabDefinition[] {
  const builtin = SettingsTabRouteDefinitions.filter((definition) => {
    if (definition.debugOnly && !context.debugFeaturesEnabled) return false
    return (context.contributionIndex.get(definition.value)?.length ?? 0) > 0
  }).map((definition) => ({
    ...definition,
    label: null,
    contributions: context.contributionIndex.get(definition.value) ?? [],
  }))

  /*
   * mod 自建 tab —— 运行期追加在产品自有 tab **之后**。
   *
   * 标签取贡献自带的 `source.modName`（mod 的展示名），不走 MessageKey：它是运行时字面量，
   * 编译期不可能有键。顺序按 tab id 字典序，保证同一批 mod 每次渲染的位置一致。
   */
  const modTabs: SettingsTabDefinition[] = []
  for (const [domain, contributions] of context.contributionIndex) {
    if (!isModOwnedSettingsTabId(domain) || contributions.length === 0) continue
    modTabs.push({
      value: domain,
      labelKey: null,
      label: contributions[0]?.source?.modName ?? domain,
      debugOnly: false,
      contributions,
    })
  }
  modTabs.sort((left, right) => String(left.value).localeCompare(String(right.value)))

  return [...builtin, ...modTabs]
}

export function isSettingsTabVisible(
  value: SettingsDomain,
  context: SettingsTabVisibilityContext
): boolean {
  return getVisibleSettingsTabDefinitions(context).some(
    (definition) => definition.value === value
  )
}

export function isSettingsTab(value: LooseOptional<string>): value is SettingsTab {
  return (
    isString(value) && SettingsTabRouteDefinitions.some((definition) => definition.value === value)
  )
}

export function isSettingsFocusTarget(value: LooseOptional<string>): value is SettingsFocusTarget {
  return (
    isString(value)
    && SettingsFocusTargetDefinitions.some((definition) => definition.value === value)
  )
}

export function getSettingsFocusElement(
  focus: SettingsFocusTarget,
  targets: SettingsFocusTargets
): LooseOptional<HTMLElement> {
  if (focus === 'provider') return targets.providerCardRef.current

  return null
}
