import {
  getSpaceDescriptor,
  type SpaceDescriptor,
  spaceRegistry,
  type SpaceRuntimeGate,
} from './DesktopCapabilityScopeDescriptors'
import type { WorkspaceSpaceKind } from './DesktopCapabilityScopes'

/**
 * 空间运行期门的问询面。
 *
 * shared 层只声明「要问什么」，装配层接「谁来答」（官方 Mod 接入名单）。
 * 反过来把服务塞进 shared 会让 renderer 也被迫认识 main 的对象图，而 renderer 恰恰
 * 只能拿到这些真值的投影。
 */
export interface SpaceRuntimeGateProbes {
  /** 官方 Mod 是否已接回当前 Platform。 */
  isDesktopModConnected: (modId: string) => boolean
}

export type SpaceRuntimeGateReasonCode = 'mod-disconnected'

/** 「这个空间此刻能不能真的干活」的完整结论——可直接进命令返回体。 */
export interface SpaceRuntimeAvailability {
  space: WorkspaceSpaceKind
  available: boolean
  /** 机读原因码；开着时为 null。 */
  reasonCode: Nullable<SpaceRuntimeGateReasonCode>
  /** 人读原因；开着时为 null。 */
  reason: Nullable<string>
}

/** 没接回的领域不是开关问题，用户无从开启，只说明暂不可用。 */
function describeClosedGate(gate: SpaceRuntimeGate): {
  reasonCode: SpaceRuntimeGateReasonCode
  reason: string
} {
  return {
    reasonCode: 'mod-disconnected',
    reason: `official mod "${gate.modId}" is not connected to the current Platform yet, so this space cannot run.`,
  }
}

/**
 * 判定某空间此刻可不可用。
 *
 * 判据全部来自 descriptor 的 `runtimeGate` 声明——网关不再自己认识任何具体门控空间。新空间
 * 只要在注册表里写清它归谁管，这条判定自动罩住它；写 `null` 就是「随包即用」。本轮反复
 * 踩的病根正是「在调用点抄一份空间闭集」：抄的那份不会跟着注册表长。
 */
export function resolveSpaceRuntimeAvailability(
  space: WorkspaceSpaceKind,
  probes: SpaceRuntimeGateProbes
): SpaceRuntimeAvailability {
  const openVerdict: SpaceRuntimeAvailability = {
    space,
    available: true,
    reasonCode: null,
    reason: null,
  }
  const gate = getSpaceDescriptor(space).runtimeGate
  if (!gate) return openVerdict

  return probes.isDesktopModConnected(gate.modId)
    ? openVerdict
    : { space, available: false, ...describeClosedGate(gate) }
}

/**
 * 门关着时的**窄裁决**：挡着没有、被哪道门挡。
 *
 * 列表项/卡片这类消费者只需要这两格：它们要画一枚徽标 + 一句说明，扛整份
 * {@link SpaceRuntimeAvailability}（含人读长句）会让值比较的等价判定跟着变宽，
 * 而那正是低频切片赖以隔离高频重渲染的东西。
 */
export interface ClosedSpaceRuntimeGate {
  space: WorkspaceSpaceKind
  reasonCode: SpaceRuntimeGateReasonCode
}

/** 门开着（或本就无门）时返回 null；关着时给窄裁决。判据仍是 {@link resolveSpaceRuntimeAvailability}。 */
export function resolveClosedSpaceRuntimeGate(
  space: WorkspaceSpaceKind,
  probes: SpaceRuntimeGateProbes
): Nullable<ClosedSpaceRuntimeGate> {
  const availability = resolveSpaceRuntimeAvailability(space, probes)
  if (availability.available || !availability.reasonCode) return null

  return { space, reasonCode: availability.reasonCode }
}

/**
 * 此刻能被用户**新建**的空间——产品入口（启动页、「添加工作区」菜单）的唯一取数口：门关着的空间
 * 不列，一个建出来就跑不了的入口比没有入口更坏。
 *
 * **入口 ≠ 数据面**：本函数只答「能不能新建」。已存在会话的可见性一律走 {@link spaceRegistry.list}
 * 全集——启用门是可用性门，关门只该拒绝「跑」，不该让存量 folder 从界面上蒸发。
 */
export function listEnterableSpaces(probes: SpaceRuntimeGateProbes): readonly SpaceDescriptor[] {
  return spaceRegistry
    .list()
    .filter((descriptor) => resolveSpaceRuntimeAvailability(descriptor.id, probes).available)
}
