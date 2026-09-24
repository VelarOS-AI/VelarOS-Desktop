/**
 * 空间运行期门在 **renderer 侧的装配**——声明单源（descriptor.runtimeGate）的第二个消费端。
 *
 * shared 层只声明「要问什么」（{@link SpaceRuntimeGateProbes}），谁来答由装配层接：两侧都读官方
 * Mod 接入名单（`isDesktopModConnected`），运行开关 main 侧读 ConfigService、renderer 侧读运行时
 * 配置投影。两端接的是同一个判定函数，因此「哪些空间受哪道门管」只写在注册表里一处。
 *
 * ## 为什么必须有这一份
 * 此前 renderer 整条绕开声明层，自己在四个调用点各抄了一份具体空间可用性与运行开关
 * 的闭集，启动页、会话列表切片、App 外壳各自再内联读一次同一个开关。后果是新增一个 gated 空间时
 * headless 侧立刻正确拦截，界面却照常把它列进「添加工作区」——因为那份闭集根本不认识它。
 *
 * ## 门 ≠ 数据可见性
 * 本模块只回答「此刻能不能新建 / 能不能跑」。已存在会话的可见性不归它管：启用门是可用性门，
 * fail 方向是**数据可见、能力拒绝**（`docs/design-principles.md` §7）。列表过滤不许读本模块。
 */
import { isDesktopModConnected } from '@mods/identityCatalog'
import { useMemo } from 'react'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  type ClosedSpaceRuntimeGate,
  listEnterableSpaces,
  resolveClosedSpaceRuntimeGate,
  resolveSpaceRuntimeAvailability,
  type SpaceRuntimeAvailability,
  type SpaceRuntimeGateProbes,
} from '@shared/capabilities/DesktopSpaceRuntimeGates'
import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'

/** 官方 Mod 接入名单（构建期固定）与运行时配置拼成的问询面；引用只随运行时配置变。 */
function useSpaceRuntimeGateProbes(): SpaceRuntimeGateProbes {
  const { advancedRuntime } = useAppConfig()
  const advancedRuntimeConfig = advancedRuntime.config

  return useMemo(
    () => ({
      isDesktopModConnected,
      isAdvancedRuntimeFlagEnabled: (flag) => advancedRuntimeConfig[flag],
    }),
    [advancedRuntimeConfig]
  )
}

/** 单个空间此刻的完整裁决（含补救文案），供输入区/舞台这类「能不能干活」的判断消费。 */
export function useSpaceRuntimeAvailability(space: WorkspaceSpaceKind): SpaceRuntimeAvailability {
  const probes = useSpaceRuntimeGateProbes()
  return useMemo(() => resolveSpaceRuntimeAvailability(space, probes), [probes, space])
}

/** 产品入口该列出的空间 id（启动页 / 「添加工作区」菜单遍历它，不再各自拼闭集）。 */
export function useEnterableWorkspaceSpaces(): readonly WorkspaceSpaceKind[] {
  const probes = useSpaceRuntimeGateProbes()
  return useMemo(() => listEnterableSpaces(probes).map((descriptor) => descriptor.id), [probes])
}

/**
 * 「这个空间此刻被门挡着吗」的查询器（引用随运行时配置变，可直接进 selector 依赖）。
 *
 * 给**列表与卡片**用：它们不过滤数据，只需要在门关着时打一枚徽标并指路。
 */
export function useClosedSpaceRuntimeGateResolver(): (
  space: WorkspaceSpaceKind
) => Nullable<ClosedSpaceRuntimeGate> {
  const probes = useSpaceRuntimeGateProbes()
  return useMemo(() => (space) => resolveClosedSpaceRuntimeGate(space, probes), [probes])
}
