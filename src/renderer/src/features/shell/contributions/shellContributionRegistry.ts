import type { ReactElement, ReactNode } from 'react'

import { isNotNull, isUndefined, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

/**
 * 壳 UI 贡献注册表：应用头部 Dock、右侧按钮区与右侧栏选项卡三根轴共用一套注册机制。
 *
 * 目前只有产品内置件。Mod 贡献随旧 Mod 宿主一起下线，Mod 体系重新设计时再定它们怎么进来。
 *
 * 本文件刻意保持**零 JSX、零组件 import**（React 只做类型导入），注册表语义可以脱离渲染树
 * 单独驱动与测试。
 */

type ShellContributionAxis = 'dock' | 'action' | 'sidePanel'

/**
 * 可见性条件 —— **闭集条件键，不是谓词函数**。
 *
 * 键之间取合取（AND）；`space` 内部取析取（任一匹配）。
 */
interface ShellContributionWhen {
  /** 当前工作区空间（`system` / `project` / `browser`）。 */
  space?: readonly WorkspaceSpaceKind[]
  /** 舞台存在（有项目区 / 系统文件区 / 辅助页签）。 */
  stageVisible?: boolean
  /** 舞台当前展开。 */
  stageOpen?: boolean
  /** 会话挂了项目根。 */
  hasProjectStage?: boolean
  /** 调试档开启。 */
  debugFeatures?: boolean
}

/** `when` 的求值上下文：壳在渲染点提供的运行态事实。 */
export interface ShellContributionConditionContext {
  space: Nullable<WorkspaceSpaceKind>
  stageVisible: boolean
  stageOpen: boolean
  hasProjectStage: boolean
  debugFeatures: boolean
}

interface ShellContributionBase {
  /** 同轴内全局唯一，形如 `builtin.<axis>.<name>`。 */
  id: string
  axis: ShellContributionAxis
  /** 同轴内升序；相同 order 按 id 字典序，保证渲染顺序可复现。 */
  order: number
  when: Nullable<ShellContributionWhen>
}

export interface ShellDockContribution extends ShellContributionBase {
  axis: 'dock'
  /** 单元格渲染；空间切换器的单元格带级联菜单，交互都在单元格内部。 */
  render: () => ReactElement
}

export interface ShellActionContribution extends ShellContributionBase {
  axis: 'action'
  /** 图标 id；由壳的图标词表解析，见 `shellContributionIcons`。 */
  iconId: string
  tooltip: string
  onSelect: () => void
  active: boolean
  disabled: boolean
}

export interface ShellSidePanelContribution extends ShellContributionBase {
  axis: 'sidePanel'
  /** 选项卡 tooltip。 */
  title: string
  /** 选项卡显示文本；缺省回落 title。 */
  label: string
  iconId: Nullable<string>
  /** 图标节点（如 worker 线程的运行中圆点）；缺席时按 iconId 取词表图标。 */
  icon: Nullable<ReactNode>
  closable: boolean
  render: () => ReactNode
}

export type ShellContribution =
  ShellDockContribution | ShellActionContribution | ShellSidePanelContribution

const DefaultShellContributionOrder = 100

/** 图标词表的回落词条：不认识的 `iconId` 走它（词表本体在 `shellContributionIcons`）。 */
export const FallbackShellContributionIconId = 'extension'

interface ShellDockContributionInput {
  id: string
  render: () => ReactElement
  order?: number
  when?: ShellContributionWhen
}

interface ShellActionContributionInput {
  id: string
  iconId: string
  tooltip: string
  onSelect: () => void
  order?: number
  active?: boolean
  disabled?: boolean
  when?: ShellContributionWhen
}

interface ShellSidePanelContributionInput {
  id: string
  title: string
  render: () => ReactNode
  label?: string
  iconId?: string
  icon?: ReactNode
  order?: number
  closable?: boolean
  when?: ShellContributionWhen
}

/**
 * 三个注册出口只做**形状归一**（补默认 order、把可选字段折成 null），不做唯一性校验：
 * 那是整批的性质，放在 {@link buildShellContributionIndex} 里一次算清，免得注册顺序影响报错内容。
 */
export function defineShellDockContribution(
  input: ShellDockContributionInput
): ShellDockContribution {
  return {
    id: input.id,
    axis: 'dock',
    order: input.order ?? DefaultShellContributionOrder,
    when: toNullable(input.when),
    render: input.render,
  }
}

export function defineShellActionContribution(
  input: ShellActionContributionInput
): ShellActionContribution {
  return {
    id: input.id,
    axis: 'action',
    order: input.order ?? DefaultShellContributionOrder,
    when: toNullable(input.when),
    iconId: input.iconId,
    tooltip: input.tooltip,
    onSelect: input.onSelect,
    active: !!input.active,
    disabled: !!input.disabled,
  }
}

export function defineShellSidePanelContribution(
  input: ShellSidePanelContributionInput
): ShellSidePanelContribution {
  return {
    id: input.id,
    axis: 'sidePanel',
    order: input.order ?? DefaultShellContributionOrder,
    when: toNullable(input.when),
    title: input.title,
    label: input.label ?? input.title,
    iconId: toNullable(input.iconId),
    icon: toNullable(input.icon),
    closable: input.closable ?? true,
    render: input.render,
  }
}

/**
 * 把一批同轴贡献折成**可复现的有序列表**，装配错误当场报出来：
 *  ① 轴不符 —— 一个注册面只收自己轴的贡献，混轴是装配错误；
 *  ② id 重复 —— 单 id 单 owner，后者胜会让界面取决于加载顺序，不可复现。
 */
function buildShellContributionIndex<TContribution extends ShellContribution>(
  contributions: readonly TContribution[],
  axis: ShellContributionAxis
): readonly TContribution[] {
  const seenIds = new Set<string>()

  for (const contribution of contributions) {
    if (contribution.axis !== axis) {
      throw new AppError(
        'VALIDATION',
        `壳贡献「${contribution.id}」属于 ${contribution.axis} 轴，不能注册进 ${axis} 轴`
      )
    }
    if (seenIds.has(contribution.id)) {
      throw new AppError('VALIDATION', `壳贡献 id 重复：${contribution.id}（单 id 单 owner）`)
    }
    seenIds.add(contribution.id)
  }

  return [...contributions].sort((left, right) =>
    left.order === right.order ? left.id.localeCompare(right.id) : left.order - right.order
  )
}

const ShellContributionFlagConditionKeys = [
  'stageVisible',
  'stageOpen',
  'hasProjectStage',
  'debugFeatures',
] as const

/** 闭集条件求值：键间合取，`space` 内析取；未声明的键一律不构成约束。 */
function evaluateShellContributionWhen(
  when: Nullable<ShellContributionWhen>,
  context: ShellContributionConditionContext
): boolean {
  if (!when) return true
  if (when.space && !(isNotNull(context.space) && when.space.includes(context.space))) return false

  return ShellContributionFlagConditionKeys.every(
    (key) => isUndefined(when[key]) || when[key] === context[key]
  )
}

/** 注册表 → 当前可见的有序贡献（索引校验 + 条件过滤，渲染侧唯一入口）。 */
export function resolveVisibleShellContributions<TContribution extends ShellContribution>(
  contributions: readonly TContribution[],
  axis: ShellContributionAxis,
  context: ShellContributionConditionContext
): readonly TContribution[] {
  return buildShellContributionIndex(contributions, axis).filter((contribution) =>
    evaluateShellContributionWhen(contribution.when, context)
  )
}
