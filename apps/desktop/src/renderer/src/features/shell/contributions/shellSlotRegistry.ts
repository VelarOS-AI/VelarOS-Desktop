import { Log } from '@velaros-ai/core'
import type { FunctionComponent } from 'react'

import {
  ModShellSlotContractVersion,
  type ModShellSlotId,
  ModShellSlotIds,
  type ModShellSlotPropsById,
  type SystemModOverview,
} from '@velaros/ipc'

import { loadShellNativeModule, type ShellNativeExport } from './modNativeModuleLoader'
import {
  type ModShellSlotContribution,
  resolveModShellSlotContributions,
} from './modShellContributionModel'

/**
 * 具名可替换槽位注册表 —— **「换掉内置件」的唯一合法通道**（蓝图 §十 10.5 裁决四）。
 *
 * 显式否决的是运行时打补丁：改原型、覆盖导出、拦截 render、全局 registry 即时改写，一条都不给。
 * 代价不在装的那天，在壳重构的那天——被打补丁的内部件没有契约，壳每次改内部实现都在无声地炸生态。
 *
 * 四条铁律的落点：
 *  1. **封闭集合 + 版本化**：清单与 props 契约住 `@velaros/ipc`（{@link ModShellSlotIds} /
 *     {@link ModShellSlotContractVersion}），变更走契约评审；本文件只做解析与查表，不发明槽位。
 *  2. **单槽位单 owner**：冲突不生效、整格回落官方（判定在 `resolveModShellSlotContributions`）。
 *  3. **替换件按 T3 规矩**：按需装载 + 逐贡献错误边界，**边界降级 = 回落官方实现**。
 *     信任级门在主进程解析期就判完了。装配点有两式，按「官方件住哪」二选一：
 *     - 官方件是宿主自己的组件 → `ShellSlotOutlet`（官方件当 children 传，缺席/崩溃回落它）；
 *     - 官方件住 `@velaros-ai/ui` 包内（会话正文两格）→ 包侧 `ReplaceableRenderSlot` 持有官方件，
 *       宿主只在 {@link readShellSlotComponent} 有货时交出替换件，否则回 `null` = 官方件。
 *  4. **槽位缺席可接受**：宿主没挂某格 → partial-activation 语义，声明照常物化、不残废激活，
 *     只留一条可读诊断（{@link ShellSlotHostMounts}）。
 */

const log = Log.tag('shell-slots')

/**
 * **本宿主真正挂了哪几格**。
 *
 * 两格都挂上了：`@velaros-ai/ui` 的会话渲染注入面开出了 `messageMarkdown` / `messageCodeBlock`
 * 两个**替换槽**（缺席 = 官方件逐字节原行为），宿主在 `desktopConversationRenderSlots` 装配点
 * 把它们接到本表上——注册表本身一行未改（铁律4 说的「开面后挂载即成」）。
 *
 * **为什么不假装挂上**：挂一个永远不会被调用的解析点，会让「槽位可用」在探针里是绿的、
 * 在真机上是死的——那比不挂更糟。反过来同理：包侧开了面而宿主不挂，mod 装了也不生效。
 */
export const ShellSlotHostMounts: readonly ModShellSlotId[] = ModShellSlotIds

export function isShellSlotMounted(slotId: ModShellSlotId): boolean {
  return ShellSlotHostMounts.includes(slotId)
}

/** 当前生效的槽位替换件（`slotId → owner`）。 */
const slotOwners = new Map<ModShellSlotId, ModShellSlotContribution>()

/**
 * 快照 → 槽位表。
 *
 * 幂等且**全量重建**：mod 停用后它的替换件必须当场消失（回落官方），因此这里不做增量合并
 * ——增量表迟早会留下一个没人认领的 owner。
 */
export function syncShellSlotRegistrations(overview: Nullable<SystemModOverview>): void {
  const { owners, conflicts } = resolveModShellSlotContributions(overview)
  slotOwners.clear()
  slotComponents.clear()
  for (const owner of owners) {
    if (!isShellSlotMounted(owner.slotId)) {
      // 宿主没这一格：不是错误，是 partial-activation（铁律4）。留诊断让 mod 作者知道
      // 「你的替换件没生效」，而不是让他对着一个看起来正常的界面猜。
      log.info('shell_slot_host_absent', {
        slotId: owner.slotId,
        modId: owner.source.modId,
        contractVersion: ModShellSlotContractVersion,
      })
      continue
    }
    slotOwners.set(owner.slotId, owner)
    preloadSlotComponent(owner)
  }
  for (const conflict of conflicts) {
    log.warn('shell_slot_conflict_rejected', {
      slotId: conflict.slotId,
      modIds: conflict.modIds,
      hint: '单槽位单 owner：争抢的槽位整格回落官方实现',
    })
  }
}

export function readShellSlotOwner(slotId: ModShellSlotId): Nullable<ModShellSlotContribution> {
  return slotOwners.get(slotId) ?? null
}

/** 槽位替换件的 props（按 id 取契约类型；壳自身的装配点据此传参）。 */
export type ShellSlotProps<TSlot extends ModShellSlotId> = ModShellSlotPropsById[TSlot]

/** 替换件组件的形状：props 按契约传，返回什么由 React 判定。 */
export type ShellSlotComponent<TSlot extends ModShellSlotId> = FunctionComponent<
  ShellSlotProps<TSlot>
>

/**
 * **已装载完毕**的替换件（`slotId → 组件`）。
 *
 * 为什么要一张同步表，而不是在装配点直接 `React.lazy`：会话正文的两格是**替换槽**，它的
 * 「不替换」信号必须是**同步**的 `null`——包侧 `ReplaceableRenderSlot` 拿到 `null` 才会渲染
 * 官方件。装配点若返回一个仍在 Suspense 的元素，包侧就认定「本次已被替换」，装载的那几十毫秒
 * 里消息正文是**空白**，而这一格空白掉的正是产品核心。
 *
 * 因此顺序反过来：`syncShellSlotRegistrations` 先把模块拉起来，装载完成前 `readShellSlot-
 * Component` 一律回 `null`（= 官方件照常渲染），装载完成后的**下一次渲染**替换件接管。
 * 不为此新开订阅通道：安装/启用 mod 与消息重渲染之间没有强序要求，而失败方向永远是官方件。
 */
const slotComponents = new Map<ModShellSlotId, FunctionComponent<never>>()

function preloadSlotComponent(owner: ModShellSlotContribution): void {
  void loadShellNativeModule<ShellNativeExport>(owner.source.modId, owner.module)
    .then((component) => {
      // 快照可能在装载期间又变过（mod 停用 / 换 owner）：只认当前表里的同一条声明。
      if (slotOwners.get(owner.slotId) !== owner) return
      slotComponents.set(owner.slotId, component as FunctionComponent<never>)
    })
    .catch(() => {
      // 装载失败已由装载器留日志；这里不重试、不降级——缺席即官方件（铁律3 的失败方向）。
    })
}

/** 取一格**当下就能同步渲染**的替换件；没人替换 / 还没装载完 / 装载失败一律回 null。 */
export function readShellSlotComponent<TSlot extends ModShellSlotId>(
  slotId: TSlot
): Nullable<ShellSlotComponent<TSlot>> {
  const component = slotComponents.get(slotId)
  return (component as Nullable<ShellSlotComponent<TSlot>>) ?? null
}
