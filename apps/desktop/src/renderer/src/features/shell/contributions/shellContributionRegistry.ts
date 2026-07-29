import { AppError } from '@velaros-ai/core/error'
import type { ReactElement, ReactNode } from 'react'

import {
  isModShellNativeTierTrusted,
  type ModShellNativeModule,
  type ModT1Card,
} from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import type { ShellCommand } from './shellContributionIntents'

/**
 * 壳 UI 贡献注册表 —— **三轴一套注册机制**（蓝图 §十 10.3 / 10.6）。
 *
 * 三根轴（全部住 manifest 的 `ui` 节，壳独家解释）：
 *  - `dock`      = 应用头部 Dock 项（**不是**会话内的 `SessionStickyDock`，两者全程带限定词）；
 *  - `action`    = 右侧按钮区图标按钮；
 *  - `sidePanel` = 右侧栏选项卡（内容走 10.1 三档渲染梯）。
 *
 * 形状照抄设置轴先例 `settingsContributionRegistry`：**builtin 与 mod 走同一个 define 出口**，
 * 注册表里两类贡献没有结构差别，只有 `source`（来源标注）不同——这就是裁决 6「自食狗粮」的
 * 验收线：官方件的专有代码路径被删掉，而不是并存一条 if-mod-then-else。
 *
 * 本文件刻意保持**零 JSX、零组件 import**（React 只做类型导入）：构造级探针
 * （`scripts/checks/shellContributionWiring.mjs`）据此 bun 直驱注册表语义，不必把渲染树拖进来。
 *
 * 信任级落点（10.1）：`render` / `icon` 这类**节点位**只有 `source === null`（= 壳自身，
 * bundled-official）能用；mod 贡献只能交声明字段（T1）或渲染档描述符（T2 沙箱 / T3 随 W3）。
 * 这条不变式在 {@link buildShellContributionIndex} 里 fail-fast，不靠约定。
 */

/** 三根轴的闭集。新增轴 = 官方演进（壳 API 版本 + `engines.shell`），不是 mod 能力。 */
export const ShellContributionAxes = ['dock', 'action', 'sidePanel'] as const

export type ShellContributionAxis = (typeof ShellContributionAxes)[number]

/** 贡献来源标注：缺省（null）即产品内置件，有值即来自某个 mod。 */
export interface ShellContributionSource {
  modId: string
  /** 展示名（manifest `module.displayName`，缺省回落 id）。 */
  modName: string
  /**
   * 信任级（来自 mod 激活态描述符）。
   *
   * 渲染侧只用它判**节点位**这一件事（见 {@link buildShellContributionIndex} 校验③）：
   * 载荷级的 T3 放行早在主进程解析期就判完了，这里是同一条判据在注册表边界上的第二道
   * ——两侧都写死，任一侧改坏都不会漏。
   */
  trust: string
}

/**
 * 可见性条件 —— **闭集条件键，不是谓词函数**（10.3）。
 *
 * v1 只认这几个键，键之间取合取（AND）；`space` 内部取析取（任一匹配）。
 * 为什么不给表达式语言：函数 / 表达式进 manifest = 代码钩子越过 §3.2 的四处白名单，
 * 且不可索引、不可审计。
 */
export interface ShellContributionWhen {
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
  /** 全局唯一（同轴内）。builtin 用 `builtin.<axis>.<name>`，mod 用 `mod.<modId>.<id>`。 */
  id: string
  axis: ShellContributionAxis
  /** 同轴内升序；相同 order 按 id 字典序，保证渲染顺序可复现。 */
  order: number
  source: Nullable<ShellContributionSource>
  when: Nullable<ShellContributionWhen>
}

export interface ShellDockContribution extends ShellContributionBase {
  axis: 'dock'
  /** 图标 id（**不是**组件引用）；由壳的 bundled 图标注册表解析，见 `shellContributionIcons`。 */
  iconId: string
  label: string
  tooltip: Nullable<string>
  /** 徽标文本（数字 / 短标签）；null 即无徽标。 */
  badge: Nullable<string>
  command: ShellCommand
  active: boolean
  disabled: boolean
  /**
   * 壳自身的 Dock 单元格渲染（仅 `source === null`）。
   *
   * 官方空间切换器的单元格带级联菜单，声明式词表表达不了；它是 bundled-official，按 10.1
   * 属 T3 档，允许直接进渲染树。mod 永远走 `render` 缺席的声明式默认渲染。
   */
  render: Nullable<() => ReactElement>
}

export interface ShellActionContribution extends ShellContributionBase {
  axis: 'action'
  iconId: string
  tooltip: string
  command: ShellCommand
  active: boolean
  disabled: boolean
}

/**
 * 渲染档描述符（10.1 三档梯）—— **右侧栏面板与聊天工具卡共用同一把梯子**。
 *
 * 三档全部实装：T1（声明式卡片 DSL，壳渲染）/ T2（沙箱 HTML，iframe）/ T3（原生 React 模块，
 * 信任级门 + 逐贡献错误边界）。**为什么档位从 W1 就先留位**：档位是贡献的一等属性，等实装时
 * 再补字段就会有一批已发布 mod 的 manifest 没有档位可判，只能猜——猜就是把信任级门变成默认放行。
 */
export type ShellRendererDescriptor =
  | { tier: 't1'; card: ModT1Card }
  | { tier: 't2'; html: string }
  | { tier: 't3'; module: ModShellNativeModule }

export interface ShellSidePanelContribution extends ShellContributionBase {
  axis: 'sidePanel'
  /** 选项卡 tooltip。 */
  title: string
  /** 选项卡显示文本；缺省回落 title。 */
  label: string
  iconId: Nullable<string>
  /** 壳自身的图标节点（仅 `source === null`，如 worker 线程的运行中圆点）。 */
  icon: Nullable<ReactNode>
  closable: boolean
  /** 壳自身的面板内容（仅 `source === null`）。 */
  render: Nullable<() => ReactNode>
  /** mod 的渲染档描述符（T1 / T2 已实装，T3 出占位）。 */
  renderer: Nullable<ShellRendererDescriptor>
}

export type ShellContribution =
  | ShellDockContribution
  | ShellActionContribution
  | ShellSidePanelContribution

/**
 * builtin 贡献的默认排序位。
 *
 * mod 贡献的 order 由 `ui.*` 解析器补默认值（1000），因此**默认落在 builtin 之后**：
 * 用户先看到产品自身的按钮，扩展在后面。mod 显式声明更小的 order 可以插到前面——
 * 这是声明式排序的正常用法，不是需要防的事。
 */
export const DefaultBuiltinShellContributionOrder = 100

/**
 * 图标词表的回落词条：不认识的 `iconId` 走它（词表本体在 `shellContributionIcons`）。
 *
 * 常量住在这里而不是词表文件，是为了让**纯核心链零组件依赖**——物化层要用它补默认值，
 * 而物化层必须能被 bun 直驱的探针加载，不能把 React 图标图拽进来。
 */
export const FallbackShellContributionIconId = 'extension'

export interface ShellDockContributionInput {
  id: string
  iconId: string
  label: string
  command: ShellCommand
  order?: number
  tooltip?: string
  badge?: string
  active?: boolean
  disabled?: boolean
  when?: ShellContributionWhen
  source?: ShellContributionSource
  render?: () => ReactElement
}

export interface ShellActionContributionInput {
  id: string
  iconId: string
  tooltip: string
  command: ShellCommand
  order?: number
  active?: boolean
  disabled?: boolean
  when?: ShellContributionWhen
  source?: ShellContributionSource
}

export interface ShellSidePanelContributionInput {
  id: string
  title: string
  label?: string
  iconId?: string
  icon?: ReactNode
  order?: number
  closable?: boolean
  when?: ShellContributionWhen
  source?: ShellContributionSource
  render?: () => ReactNode
  renderer?: ShellRendererDescriptor
}

/**
 * 三个注册出口只做**形状归一**（补默认 order、把可选字段折成 null），不做唯一性 / 越权校验：
 * 那些是**整批**的性质，放在 {@link buildShellContributionIndex} 里一次算清，
 * 免得注册顺序影响报错内容（照抄设置轴的同一条理由）。
 */
export function defineShellDockContribution(
  input: ShellDockContributionInput
): ShellDockContribution {
  return {
    id: input.id,
    axis: 'dock',
    order: input.order ?? DefaultBuiltinShellContributionOrder,
    source: input.source ?? null,
    when: input.when ?? null,
    iconId: input.iconId,
    label: input.label,
    tooltip: input.tooltip ?? null,
    badge: input.badge ?? null,
    command: input.command,
    active: input.active === true,
    disabled: input.disabled === true,
    render: input.render ?? null,
  }
}

export function defineShellActionContribution(
  input: ShellActionContributionInput
): ShellActionContribution {
  return {
    id: input.id,
    axis: 'action',
    order: input.order ?? DefaultBuiltinShellContributionOrder,
    source: input.source ?? null,
    when: input.when ?? null,
    iconId: input.iconId,
    tooltip: input.tooltip,
    command: input.command,
    active: input.active === true,
    disabled: input.disabled === true,
  }
}

export function defineShellSidePanelContribution(
  input: ShellSidePanelContributionInput
): ShellSidePanelContribution {
  return {
    id: input.id,
    axis: 'sidePanel',
    order: input.order ?? DefaultBuiltinShellContributionOrder,
    source: input.source ?? null,
    when: input.when ?? null,
    title: input.title,
    label: input.label ?? input.title,
    iconId: input.iconId ?? null,
    icon: input.icon ?? null,
    closable: input.closable !== false,
    render: input.render ?? null,
    renderer: input.renderer ?? null,
  }
}

function hasNodeSlot(contribution: ShellContribution): boolean {
  if (contribution.axis === 'dock') return contribution.render !== null
  if (contribution.axis === 'sidePanel') return contribution.render !== null || contribution.icon !== null
  return false
}

/**
 * 把一批同轴贡献折成**可复现的有序列表**，并把装配错误当场炸出来。
 *
 * 四条校验，全部 fail-fast（拒载优先于静默降级，§3.4 C26）：
 *  ① 轴不符 —— 一个注册面只收自己轴的贡献，混轴是装配错误；
 *  ② id 重复 —— **单 id 单 owner**：后者胜会让用户看到的界面取决于加载顺序，不可复现；
 *  ③ mod 带节点位 —— `render` / `icon` 是 T3 档（同进程同渲染树），**按信任级判**：
 *     `bundled-official` / `marketplace-signed` 放行，其余拒载；mod 想要自定义 UI 走 T2 沙箱（10.1）。
 *     （W1-W2 期这条是「只有 source===null 放行」，W3 起按信任级——判据从「是不是壳自己」
 *     换成「够不够格」，与 T3 档同一道门。）
 *  ④ mod 带 builtin 回调意图 —— `builtin-callback` 是壳自身的回调位，manifest 解析器物理
 *     不产出它；出现即说明有人绕过声明式意图闭集（10.4）。
 */
export function buildShellContributionIndex<TContribution extends ShellContribution>(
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
    if (
      contribution.source !== null
      && hasNodeSlot(contribution)
      && !isModShellNativeTierTrusted(contribution.source.trust)
    ) {
      throw new AppError(
        'VALIDATION',
        `mod 贡献「${contribution.id}」不得直接提供渲染节点：T3 档限 bundled-official / marketplace-signed（当前 ${contribution.source.trust || '未知'}）`
      )
    }
    if (contribution.axis !== 'sidePanel' && contribution.source !== null) {
      if (contribution.command.kind === 'builtin-callback') {
        throw new AppError(
          'VALIDATION',
          `mod 贡献「${contribution.id}」不得声明 builtin-callback：命令只能是 10.4 的声明式意图`
        )
      }
    }
  }

  return [...contributions].sort((left, right) =>
    left.order === right.order ? left.id.localeCompare(right.id) : left.order - right.order
  )
}

/** 闭集条件求值：键间合取，`space` 内析取；未声明的键一律不构成约束。 */
export function evaluateShellContributionWhen(
  when: Nullable<ShellContributionWhen>,
  context: ShellContributionConditionContext
): boolean {
  if (!when) return true
  if (when.space && !(context.space !== null && when.space.includes(context.space))) return false
  if (when.stageVisible !== undefined && when.stageVisible !== context.stageVisible) return false
  if (when.stageOpen !== undefined && when.stageOpen !== context.stageOpen) return false
  if (when.hasProjectStage !== undefined && when.hasProjectStage !== context.hasProjectStage) return false
  if (when.debugFeatures !== undefined && when.debugFeatures !== context.debugFeatures) return false

  return true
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
