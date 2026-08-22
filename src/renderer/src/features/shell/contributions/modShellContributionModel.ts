import { toOptional } from '@velaros-ai/core'

import type {
  ModShellActionItem,
  ModShellCommand,
  ModShellContributionDeclaration,
  ModShellDockItem,
  ModShellNativeModule,
  ModShellPageItem,
  ModShellRenderer,
  ModShellSidePanelItem,
  ModShellSlotId,
  ModShellWhenCondition,
  SystemModOverview,
  SystemModPackDescriptor,
} from '@velaros/ipc'

import {
  isWorkspaceSpaceKind,
  type WorkspaceSpaceKind,
} from '@shared/capabilities/DesktopCapabilityScopes'

import type { ShellCommand } from './shellContributionIntents'
import {
  defineShellActionContribution,
  defineShellDockContribution,
  defineShellSidePanelContribution,
  FallbackShellContributionIconId,
  type ShellActionContribution,
  type ShellContributionSource,
  type ShellContributionWhen,
  type ShellDockContribution,
  type ShellRendererDescriptor,
  type ShellSidePanelContribution,
} from './shellContributionRegistry'

/**
 * mod 壳 UI 声明的**物化层**：`ui.dock` / `ui.actions` / `ui.sidePanels` → 三轴注册项；
 * `ui.toolCards` → 聊天工具卡模板。
 *
 * 与 builtin 注册项走同一个 `defineShell*Contribution` 出口——两类贡献在注册表里没有任何结构
 * 差别，只有 `source`（来源标注）不同。这就是「一套注册机制，两类贡献」（蓝图 §10.6 / §3.5 同构）。
 *
 * 零 React、纯模型：构造级探针要断言的正是这一层（激活态感知 / 来源标注 / 停用即消失 /
 * 意图闭集不被绕过），不该被组件图绑架（形状照抄 `modSettingsModel`）。
 *
 * 免重启：输入是 `SystemModOverview` 快照，启停 mod 会刷新它，注册项随之增删
 * （ModService 的 activatePack / deactivate 已是进程内即时生效）。
 */

/** 一条待物化的 mod 壳贡献：声明 + 它属于谁。 */
interface ModShellContributionBinding {
  modId: string
  modName: string
  /** 激活态描述符里的信任级（T3 节点位判据，随来源标注一路带到注册表）。 */
  trust: string
  declaration: ModShellContributionDeclaration
}

/** 激活态：只有这两态的 mod 会出现在界面上（蓝图 §3.5 修订第 2 条「装了才出现」）。 */
function isActivePack(pack: SystemModPackDescriptor): boolean {
  return pack.status === 'active' || pack.status === 'partial'
}

/**
 * 从 mod 总览里收集所有该渲染的壳贡献。
 *
 * 三条不变式（与设置轴逐字同构）：
 *  ① **激活态感知**：非 active/partial 的 pack 一律不出贡献。主进程已经在 `status` 不对时把
 *     `shellContributions` 置 null，这里再判一次是把「装了才出现」写死在两侧，任一侧改坏都不会漏；
 *  ② **停用不清值**：这里只影响「渲染什么」，从不触碰该 mod 的落盘数据（§3.7 孤儿保全）；
 *  ③ 随包内置轴 mod（`bundled`）不参与：它的贡献 Desktop 早已直连消费。
 */
export function collectModShellContributionBindings(
  overview: Nullable<SystemModOverview>
): readonly ModShellContributionBinding[] {
  if (!overview) return []
  const bindings: ModShellContributionBinding[] = []
  for (const pack of overview.packs) {
    if (!isActivePack(pack)) continue
    const declaration = pack.shellContributions
    if (!declaration) continue
    bindings.push({
      modId: pack.id,
      modName: pack.displayName || pack.id,
      trust: pack.trust,
      declaration,
    })
  }
  return bindings
}

function buildContributionId(modId: string, itemId: string): string {
  return `mod.${modId}.${itemId}`
}

/** 来源标注（含信任级）：注册表的节点位校验与审计都读这一份，物化层不另造第二份。 */
function toShellSource(binding: ModShellContributionBinding): ShellContributionSource {
  return { modId: binding.modId, modName: binding.modName, trust: binding.trust }
}

/**
 * 命令直传 —— manifest 里的四条意图与运行时意图是**同一个闭集**，物化只做形状归一。
 *
 * 这里刻意不留任何「翻译」空间：解析器已经把闭集外的 kind 丢掉了，物化再翻一次就会出现
 * 第二处闭集定义，两边迟早漂移（§8.4 收敛铁律）。
 *
 * 导出是给 T1 卡片 DSL 的 `textButton` 用的：卡模板里的命令与三轴的命令必须归一到**同一个**
 * 运行时形状，否则「按钮能干什么」就有了两套判定。
 */
export function toShellCommand(command: ModShellCommand): ShellCommand {
  if (command.kind === 'invoke-capability')
    return {
      kind: 'invoke-capability',
      capabilityId: command.capabilityId,
      operation: command.operation,
      input: command.input ? { ...command.input } : null,
    }
  return command
}

/**
 * 条件归一：`space` 里不认识的字面量**丢弃而不是忽略整条条件**。
 *
 * 为什么丢弃后允许留下空数组：空 `space` 数组求值恒为 false，贡献不显示——这是 fail-closed。
 * 反过来把整条 `when` 扔掉会让贡献在**所有**空间显示，等于把 mod 的可见性声明放大，
 * 那才是危险的宽容。
 */
function toShellWhen(when: LooseOptional<ModShellWhenCondition>): Nullable<ShellContributionWhen> {
  if (!when) return null
  const spaces: LooseOptional<WorkspaceSpaceKind[]> = when.space?.filter(isWorkspaceSpaceKind)
  const normalized: ShellContributionWhen = {
    space: toOptional(spaces),
    stageVisible: when.stageVisible,
    stageOpen: when.stageOpen,
    hasProjectStage: when.hasProjectStage,
    debugFeatures: when.debugFeatures,
  }
  const hasAnyCondition = Object.values(normalized).some((value) => value !== undefined)
  return hasAnyCondition ? normalized : null
}

function materializeDockItem(
  binding: ModShellContributionBinding,
  item: ModShellDockItem
): ShellDockContribution {
  return defineShellDockContribution({
    id: buildContributionId(binding.modId, item.id),
    iconId: item.iconId ?? FallbackShellContributionIconId,
    label: item.label,
    order: item.order,
    command: toShellCommand(item.command),
    source: toShellSource(binding),
    tooltip: item.tooltip,
    badge: item.badge,
    when: toOptional(toShellWhen(item.when)),
  })
}

function materializeActionItem(
  binding: ModShellContributionBinding,
  item: ModShellActionItem
): ShellActionContribution {
  return defineShellActionContribution({
    id: buildContributionId(binding.modId, item.id),
    iconId: item.iconId ?? FallbackShellContributionIconId,
    tooltip: item.tooltip,
    order: item.order,
    command: toShellCommand(item.command),
    source: toShellSource(binding),
    when: toOptional(toShellWhen(item.when)),
  })
}

/**
 * 渲染档描述符归一。
 *
 * 三档的协议形状与注册表形状已经逐字相同（载荷在主进程解析完才下发），因此这里是**恒等透传**
 * ——留这个函数是为了让「协议 → 注册表」有一个显式的归一点：哪天两侧形状真的分叉，
 * 分叉点必须是一处可读的函数，而不是散在三个 materialize 里。
 */
function toShellRendererDescriptor(renderer: ModShellRenderer): ShellRendererDescriptor {
  return renderer
}

function materializeSidePanelItem(
  binding: ModShellContributionBinding,
  item: ModShellSidePanelItem
): ShellSidePanelContribution {
  return defineShellSidePanelContribution({
    id: buildContributionId(binding.modId, item.id),
    title: item.title,
    order: item.order,
    renderer: toShellRendererDescriptor(item.renderer),
    source: toShellSource(binding),
    label: item.label,
    iconId: item.iconId,
    when: toOptional(toShellWhen(item.when)),
  })
}

export function materializeModShellDockContributions(
  overview: Nullable<SystemModOverview>
): readonly ShellDockContribution[] {
  return collectModShellContributionBindings(overview).flatMap((binding) =>
    binding.declaration.dock.map((item) => materializeDockItem(binding, item))
  )
}

export function materializeModShellActionContributions(
  overview: Nullable<SystemModOverview>
): readonly ShellActionContribution[] {
  return collectModShellContributionBindings(overview).flatMap((binding) =>
    binding.declaration.actions.map((item) => materializeActionItem(binding, item))
  )
}

export function materializeModShellSidePanelContributions(
  overview: Nullable<SystemModOverview>
): readonly ShellSidePanelContribution[] {
  return collectModShellContributionBindings(overview).flatMap((binding) =>
    binding.declaration.sidePanels.map((item) => materializeSidePanelItem(binding, item))
  )
}

/** Host 派生的外部页面全局 id；manifest 里不存在这一个字段。 */
type ModShellPageContributionId = `mod-page:${string}:${string}`

/** Host 派生的外部页面路径；所有外部页面都被约束在 `/mods/` 命名空间内。 */
type ModShellPageContributionPath = `/mods/${string}/${string}`

export interface ModShellPageContribution {
  id: ModShellPageContributionId
  localId: string
  path: ModShellPageContributionPath
  label: string
  iconId: string
  order: number
  showInSidebar: boolean
  source: ShellContributionSource
  renderer: ShellRendererDescriptor
}

function materializePageItem(
  binding: ModShellContributionBinding,
  item: ModShellPageItem
): ModShellPageContribution {
  const encodedModId = encodeURIComponent(binding.modId)
  return {
    id: `mod-page:${encodedModId}:${item.id}`,
    localId: item.id,
    path: `/mods/${encodedModId}/${item.id}`,
    label: item.label,
    iconId: item.iconId ?? FallbackShellContributionIconId,
    order: item.order,
    showInSidebar: item.showInSidebar,
    source: toShellSource(binding),
    renderer: toShellRendererDescriptor(item.renderer),
  }
}

/**
 * 外部页面跟随同一份 Mod overview 生命周期：启用出现、停用消失。
 *
 * 相同全局 id / 路径的 claim 全部丢弃，而不是按扫描顺序挑一个赢家。正常包经主进程解析后
 * 不会产生冲突；这里仍防御 IPC 测试桩或未来第二类动态页面来源，确保冲突失败方向恒为“不注册”。
 */
export function materializeModShellPageContributions(
  overview: Nullable<SystemModOverview>
): readonly ModShellPageContribution[] {
  const claims: ModShellPageContribution[] = collectModShellContributionBindings(overview).flatMap(
    (binding) => (binding.declaration.pages ?? []).map((item) => materializePageItem(binding, item))
  )
  const idCounts = new Map<string, number>()
  const pathCounts = new Map<string, number>()
  for (const claim of claims) {
    idCounts.set(claim.id, (idCounts.get(claim.id) ?? 0) + 1)
    pathCounts.set(claim.path, (pathCounts.get(claim.path) ?? 0) + 1)
  }
  return claims.filter((claim) => idCounts.get(claim.id) === 1 && pathCounts.get(claim.path) === 1)
}

/**
 * 自定义工具结果卡的物化项。
 *
 * 与三轴不同，它**不进注册表**：工具卡的位置与可见性由消息流里那次工具调用决定，不由 order /
 * when 决定（见解析器同名判决）。因此这里只产出「工具名 → 模板 + 来源」，接线在
 * `modToolCardChannel`。
 */
export interface ModToolCardContribution {
  toolName: string
  source: ShellContributionSource
  renderer: ShellRendererDescriptor
}

/**
 * **单工具单 owner**：两个 mod 声明同一个工具名 → 先到先得 + 后者丢弃。
 *
 * 为什么不是「后者胜」：那会让用户看到的卡取决于 pack 扫描顺序，不可复现（与三轴 id 冲突
 * 同一条判决）。壳内置工具名的占用冲突不在这里判——那需要读 `ToolRenderRegistry`，属渲染层。
 */
export function materializeModToolCardContributions(
  overview: Nullable<SystemModOverview>
): readonly ModToolCardContribution[] {
  const byToolName = new Map<string, ModToolCardContribution>()
  for (const binding of collectModShellContributionBindings(overview)) {
    for (const item of binding.declaration.toolCards) {
      if (byToolName.has(item.toolName)) continue
      byToolName.set(item.toolName, {
        toolName: item.toolName,
        source: toShellSource(binding),
        renderer: toShellRendererDescriptor(item.renderer),
      })
    }
  }
  return [...byToolName.values()]
}

/** 一格槽位的当前 owner（替换件 + 它属于谁）。 */
export interface ModShellSlotContribution {
  slotId: ModShellSlotId
  source: ShellContributionSource
  module: ModShellNativeModule
}

interface ModShellSlotResolution {
  owners: readonly ModShellSlotContribution[]
  /** 被争抢因而**整格回落官方**的槽位（可读诊断进日志 / mod 注册表页）。 */
  conflicts: ReadonlyArray<{ slotId: ModShellSlotId; modIds: readonly string[] }>
}

/**
 * **单槽位单 owner**（10.5 铁律2）—— 争抢的槽位**两边都不生效，整格回落官方实现**。
 *
 * 为什么不是工具卡那条「先到先得」：工具卡是**新增**一张卡（谁先来都只是多出一个东西），
 * 槽位是**替换掉内置件**（谁赢，用户看到的产品核心就变成谁的）。先到先得在这里等于让
 * pack 扫描顺序决定产品长相；而「争抢即回落官方」与加载顺序无关，可复现，且失败方向是安全的
 * ——回落到我们自己的实现，永远不是空白。
 */
export function resolveModShellSlotContributions(
  overview: Nullable<SystemModOverview>
): ModShellSlotResolution {
  const claims = new Map<ModShellSlotId, ModShellSlotContribution[]>()
  for (const binding of collectModShellContributionBindings(overview)) {
    for (const item of binding.declaration.slots) {
      const claim: ModShellSlotContribution = {
        slotId: item.slotId,
        source: toShellSource(binding),
        module: item.module,
      }
      claims.set(item.slotId, [...(claims.get(item.slotId) ?? []), claim])
    }
  }

  const owners: ModShellSlotContribution[] = []
  const conflicts: Array<{ slotId: ModShellSlotId; modIds: readonly string[] }> = []
  for (const [slotId, slotClaims] of claims) {
    if (slotClaims.length === 1 && slotClaims[0]) {
      owners.push(slotClaims[0])
      continue
    }
    conflicts.push({ slotId, modIds: slotClaims.map((claim) => claim.source.modId) })
  }
  return { owners, conflicts }
}
