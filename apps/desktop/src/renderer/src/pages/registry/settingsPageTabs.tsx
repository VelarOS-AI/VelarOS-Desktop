import { isString } from '@velaros-ai/core'

// 只引注册表的**纯核心**（零组件、零 JSX）：本文件因此不把设置组件图拽进
// 路由/守卫这一侧的依赖树（App.tsx 与 onboarding 走 settingsRouteGuards 的既有接缝）。
import type { SettingsContribution } from '@components/settings/registry/settingsContributionRegistry'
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
export type { SettingsContribution } from '@components/settings/registry/settingsContributionRegistry'

export interface SettingsTabDefinition {
  value: SettingsTab
  labelKey: MessageKey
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
  contributionIndex: ReadonlyMap<SettingsTab, readonly SettingsContribution[]>
}

/**
 * 把全部注册分区折成领域索引。
 *
 * 完整性校验（id 重复 / 未知领域 / 非豁免领域零分区）在这里 fail-fast，形状照抄
 * `pageRegistry.buildPageDefinitions` 的先例：装配错误当场炸，不留给用户去发现空白 tab。
 */
export function buildSettingsTabContributionIndex(
  contributions: readonly SettingsContribution[]
): ReadonlyMap<SettingsTab, readonly SettingsContribution[]> {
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
 * 云端资格不再在这里判：插件市场的 `pluginMarketplace` 门此前挂在 tab 可见性上，分区搬进
 * 聚合页之后由 `AppResourcePluginMarketplacePanel` 自己渲染 `CloudPlanFeatureGate`——
 * 门在分区里，聚合页不因某一格没资格就整页消失。
 */
export function getVisibleSettingsTabDefinitions(
  context: SettingsTabVisibilityContext
): readonly SettingsTabDefinition[] {
  return SettingsTabRouteDefinitions.filter((definition) => {
    if (definition.debugOnly && !context.debugFeaturesEnabled) return false
    return (context.contributionIndex.get(definition.value)?.length ?? 0) > 0
  }).map((definition) => ({
    ...definition,
    contributions: context.contributionIndex.get(definition.value) ?? [],
  }))
}

export function isSettingsTabVisible(
  value: SettingsTab,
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
