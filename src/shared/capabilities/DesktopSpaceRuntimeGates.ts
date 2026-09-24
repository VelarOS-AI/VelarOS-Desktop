import { getSpaceDescriptor, spaceRegistry } from './DesktopCapabilityScopeDescriptors'
import type { WorkspaceSpaceKind } from './DesktopCapabilityScopes'

export type SpaceRuntimeGateReasonCode = 'not-connected'

/** 「这个空间此刻能不能真的干活」的完整结论——可直接进命令返回体。 */
export interface SpaceRuntimeAvailability {
  space: WorkspaceSpaceKind
  available: boolean
  /** 机读原因码；开着时为 null。 */
  reasonCode: Nullable<SpaceRuntimeGateReasonCode>
  /** 人读原因；开着时为 null。 */
  reason: Nullable<string>
}

/**
 * 判定某空间此刻可不可用。判据只有 descriptor 的 `connected`：还没接回当前 Platform 的空间，
 * 会话跑不起来，用户也无从开启，只说明暂不可用。
 */
export function resolveSpaceRuntimeAvailability(
  space: WorkspaceSpaceKind
): SpaceRuntimeAvailability {
  if (getSpaceDescriptor(space).connected) {
    return { space, available: true, reasonCode: null, reason: null }
  }
  return {
    space,
    available: false,
    reasonCode: 'not-connected',
    reason: 'it is not connected to the current Platform yet, so it cannot run.',
  }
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

/** 门开着时返回 null；关着时给窄裁决。 */
export function resolveClosedSpaceRuntimeGate(
  space: WorkspaceSpaceKind
): Nullable<ClosedSpaceRuntimeGate> {
  return getSpaceDescriptor(space).connected ? null : { space, reasonCode: 'not-connected' }
}

/**
 * 此刻能被用户**新建**的空间——产品入口（启动页、「添加工作区」菜单）的唯一取数口：门关着的空间
 * 不列，一个建出来就跑不了的入口比没有入口更坏。
 *
 * **入口 ≠ 数据面**：这里只答「能不能新建」。已存在会话的可见性一律走 `spaceRegistry.list`
 * 全集——关门只该拒绝「跑」，不该让存量 folder 从界面上蒸发。
 */
export const EnterableWorkspaceSpaces: readonly WorkspaceSpaceKind[] = spaceRegistry
  .list()
  .filter((descriptor) => descriptor.connected)
  .map((descriptor) => descriptor.id)
