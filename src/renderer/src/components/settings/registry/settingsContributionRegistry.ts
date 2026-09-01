import { toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ReactElement, RefObject } from 'react'

import {
  type AppResourcePluginId,
  isModOwnedSettingsTabId,
  type ModOwnedSettingsTabId,
} from '@velaros/ipc'

import type { MessageKey, TranslateParams } from '@/i18n'
import type { SettingsTab } from '@/pages/registry/settingsRouteContract'

/**
 * 设置分区注册表 —— **一套注册机制，两类分区**（蓝图 §3.5 修订第 3 条）。
 *
 * 取代了硬编码的 `SettingsTabRenderers` 穷举 map。核心差别不在写法，在**约束**：
 *  - 旧 map 是 `Record<SettingsTab, Renderer>`，结构上锁死「一个 tab 恰好一个渲染器」，
 *    外来分区无处可插；
 *  - 注册表是一串 `defineSettingsContribution(...)`，一个领域可以有 N 条，**builtin 与
 *    mod 贡献走同一个出口**——这正是裁决 6「自食狗粮」的验收线：专有代码路径被删掉，
 *    而不是并存一条 if-mod-then-else。
 *
 * 用户视图仍按**功能领域**组织（§3.5 C6：不给普通用户强加 mod 心智）：领域 = 设置页的 tab，
 * mod 分区归入声明的领域区并带 `source` 来源标注，mod 注册表只是高级视图。
 *
 * 本文件刻意保持**零 JSX、零组件 import**（只有类型导入，运行时可裸跑）：构造级探针据此
 * 直驱注册表语义，不必把整个组件图拖进来。
 */

/**
 * 设置领域 = 设置页的一个 tab。
 *
 * 两段：产品自有的**静态闭集**（`settingsRouteContract` 持有）+ mod **运行期自建**的
 * `mod.<modId>`。后者不进静态闭集是刻意的——静态闭集与 `MessageKey` 标签表编译期咬合，
 * 而 mod 的 tab 名是运行时字面量；硬塞进去只能把咬合拆掉，两边都变松。
 */
export type SettingsDomain = SettingsTab | ModOwnedSettingsTabId

/** 分区来源标注：Mod 与资源插件是两套生命周期，注册表里也保留这条边界。 */
type SettingsContributionSource =
  | {
      kind: 'mod'
      modId: string
      /** 展示名（manifest `module.displayName`，缺省回落 id）。 */
      name: string
    }
  | {
      kind: 'plugin'
      pluginId: AppResourcePluginId
      name: string
    }

interface SettingsContributionRenderContext {
  providerCardRef: RefObject<LooseOptional<HTMLDivElement>>
  t: (key: MessageKey, params?: TranslateParams) => string
  /** 在设置页内跳到另一个领域区（mod 注册表页的「打开设置」入口用）。 */
  openDomain: (domain: SettingsDomain) => void
}

export interface SettingsContribution {
  /** 全局唯一。builtin 用 `builtin.<domain>`，mod 用 `mod.<modId>.<groupId>`。 */
  id: string
  domain: SettingsDomain
  /** 同领域内升序；相同 order 按 id 字典序，保证渲染顺序可复现。 */
  order: number
  source: Nullable<SettingsContributionSource>
  /** 官方编译期 Mod 自建 tab 可提供本地化标签；外部 Mod 继续使用 manifest 展示名。 */
  tabLabelKey: Nullable<MessageKey>
  render: (context: SettingsContributionRenderContext) => ReactElement
}

interface SettingsContributionInput {
  id: string
  domain: SettingsDomain
  order?: number
  source?: SettingsContributionSource
  tabLabelKey?: MessageKey
  render: (context: SettingsContributionRenderContext) => ReactElement
}

/**
 * builtin 分区的默认排序位。
 *
 * mod 分区的 order 由 `ui.settings` 解析器补默认值（1000），因此**默认落在 builtin 之后**：
 * 用户先看到产品自身的设置，扩展在下面。mod 显式声明更小的 order 可以插到前面——这是
 * 声明式排序的正常用法，不是需要防的事。
 */
const DefaultBuiltinContributionOrder = 100

/**
 * 唯一的注册出口。builtin 与 mod 贡献都从这里进来——**没有第二条通道**。
 *
 * 只做形状归一（补默认 order、把可选 source 折成 null），不做唯一性 / 领域校验：
 * 那些是**整批**的性质，放在 {@link buildSettingsContributionIndex} 里一次算清，
 * 免得注册顺序影响报错内容。
 */
export function defineSettingsContribution(input: SettingsContributionInput): SettingsContribution {
  return {
    id: input.id,
    domain: input.domain,
    order: input.order ?? DefaultBuiltinContributionOrder,
    source: toNullable(input.source),
    tabLabelKey: toNullable(input.tabLabelKey),
    render: input.render,
  }
}

interface SettingsContributionIndexOptions {
  /** 领域闭集（= 设置页 tab 清单）。不在其中的领域声明一律报错，不静默丢。 */
  domains: readonly SettingsDomain[]
  /**
   * 允许零贡献的领域。
   *
   * 路由重定向占位和条件物化领域可以合法为空；其余领域为空 = builtin 分区漏注册，属装配
   * 错误：宁可当场炸，也不要用户打开设置页看到一个空白 tab。
   * （形状照抄 `pageRegistry.buildPageDefinitions` 的完整性校验先例。）
   */
  domainsAllowedEmpty?: readonly SettingsDomain[]
}

/**
 * 把一批贡献折成「领域 → 有序分区列表」的索引，并把装配错误当场炸出来。
 *
 * 三条校验，全部 fail-fast：
 *  ① id 重复 —— 后者胜会让用户看到的界面取决于注册顺序，不可复现（同 §3.4「拒载优先于静默降级」）；
 *  ② 领域不在闭集 —— mod 侧解析期已归一过，这里再拦是防 builtin 侧手滑；
 *  ③ 非豁免领域零贡献 —— 空白 tab 是装配漏接，不是合法状态。
 */
export function buildSettingsContributionIndex(
  contributions: readonly SettingsContribution[],
  options: SettingsContributionIndexOptions
): ReadonlyMap<SettingsDomain, readonly SettingsContribution[]> {
  const knownDomains = new Set<string>(options.domains)
  const allowedEmpty = new Set<string>(options.domainsAllowedEmpty ?? [])
  const byDomain = new Map<SettingsDomain, SettingsContribution[]>()
  const seenIds = new Set<string>()

  for (const contribution of contributions) {
    if (seenIds.has(contribution.id)) {
      throw new AppError('VALIDATION', `设置分区 id 重复：${contribution.id}`)
    }
    seenIds.add(contribution.id)
    // mod 自建 tab 不在静态闭集里，但它是合法领域——按 id 形状放行（`mod.` 前缀已与闭集隔开）。
    if (!knownDomains.has(contribution.domain) && !isModOwnedSettingsTabId(contribution.domain)) {
      throw new AppError(
        'VALIDATION',
        `设置分区「${contribution.id}」声明了未知领域：${contribution.domain}`
      )
    }
    const bucket = byDomain.get(contribution.domain)
    if (bucket) bucket.push(contribution)
    else byDomain.set(contribution.domain, [contribution])
  }

  for (const domain of options.domains) {
    if (byDomain.has(domain) || allowedEmpty.has(domain)) continue
    throw new AppError('VALIDATION', `设置领域「${domain}」没有任何注册分区`)
  }

  const index = new Map<SettingsDomain, readonly SettingsContribution[]>()
  for (const [domain, bucket] of byDomain) {
    index.set(
      domain,
      [...bucket].sort((left, right) =>
        left.order === right.order ? left.id.localeCompare(right.id) : left.order - right.order
      )
    )
  }
  return index
}
