import { Log } from '@velaros-ai/core'

import {
  ModShellSlotContractVersion,
  type ModShellSlotId,
  ModShellSlotIds,
  type ModShellSlotPropsById,
  type SystemModOverview,
} from '@velaros/ipc'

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
 *  3. **替换件按 T3 规矩**：lazy 分包 + 逐贡献错误边界，**边界降级 = 回落官方实现**
 *     （见 `ShellSlotOutlet`）。信任级门在主进程解析期就判完了。
 *  4. **槽位缺席可接受**：宿主没挂某格 → partial-activation 语义，声明照常物化、不残废激活，
 *     只留一条可读诊断（{@link ShellSlotHostMounts}）。
 */

const log = Log.tag('shell-slots')

/**
 * **本宿主真正挂了哪几格**。
 *
 * v1 为空：`message.markdown` / `message.codeBlock` 的官方实现住 `@velaros-ai/ui` 包内
 * （`MessageMarkdownBlocks.tsx` 由 `MessageContentBlock` 硬 import），产品壳当前**没有**注入点
 * 可以在那两处包一层槽位解析。按铁律4 这属于「宿主不提供某槽」——声明照常解析、照常报诊断，
 * 一旦包侧开出注入面，把 id 加进这张表 + 在装配点用 `ShellSlotOutlet` 包一层即可生效，
 * 注册表本身不动。
 *
 * **为什么不假装挂上**：挂一个永远不会被调用的解析点，会让「槽位可用」在探针里是绿的、
 * 在真机上是死的——那比不挂更糟。
 */
export const ShellSlotHostMounts: readonly ModShellSlotId[] = []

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
