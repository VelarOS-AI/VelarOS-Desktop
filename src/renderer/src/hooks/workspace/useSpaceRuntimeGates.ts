/**
 * 空间运行期门在 **renderer 侧的装配**——声明单源（descriptor.runtimeGate）的第二个消费端。
 *
 * shared 层只声明「要问什么」（{@link SpaceRuntimeGateProbes}），谁来答由装配层接：main 侧接
 * ModService / ConfigService，renderer 侧接这两者在渲染层的**投影**（mod 概览快照 + 运行时配置）。
 * 两端接的是同一个判定函数，因此「哪些空间受哪道门管」只写在注册表里一处。
 *
 * ## 为什么必须有这一份
 * 此前 renderer 整条绕开声明层，自己在四个调用点各抄了一份具体 Mod 激活态与运行开关
 * 的闭集，启动页、会话列表切片、App 外壳各自再内联读一次同一个开关。后果是新增一个 gated 空间时
 * headless 侧立刻正确拦截，界面却照常把它列进「添加工作区」——因为那份闭集根本不认识它。
 *
 * ## 门 ≠ 数据可见性
 * 本模块只回答「此刻能不能新建 / 能不能跑」。已存在会话的可见性不归它管：启用门是可用性门，
 * fail 方向是**数据可见、能力拒绝**（`docs/design-principles.md` §7）。列表过滤不许读本模块。
 */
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
import {
  isAgentModActiveInOverview,
  useShellModOverview,
} from '@/features/shell/contributions/useShellContributions'

/**
 * 两个真值投影拼成的问询面。
 *
 * mod 概览可能尚未到达（首帧 `null`）：此时一律判「未激活」，即 fail-closed。这与 main 侧一致——
 * 门开着才放行，不确定就当关着，最坏结果只是入口晚一帧出现。
 */
function useSpaceRuntimeGateProbes(): SpaceRuntimeGateProbes {
  const { advancedRuntime } = useAppConfig()
  const modShellOverview = useShellModOverview()
  const advancedRuntimeConfig = advancedRuntime.config

  return useMemo(
    () => ({
      isAgentModActive: (modId) => isAgentModActiveInOverview(modShellOverview, modId),
      isAdvancedRuntimeFlagEnabled: (flag) => advancedRuntimeConfig[flag],
    }),
    [advancedRuntimeConfig, modShellOverview]
  )
}

/** 单个空间此刻的完整裁决（含补救文案），供输入区/舞台这类「能不能干活」的判断消费。 */
export function useSpaceRuntimeAvailability(
  space: WorkspaceSpaceKind
): SpaceRuntimeAvailability {
  const probes = useSpaceRuntimeGateProbes()
  return useMemo(() => resolveSpaceRuntimeAvailability(space, probes), [probes, space])
}

/** 产品入口该列出的空间 id（启动页 / 「添加工作区」菜单遍历它，不再各自拼闭集）。 */
export function useEnterableWorkspaceSpaces(): readonly WorkspaceSpaceKind[] {
  const probes = useSpaceRuntimeGateProbes()
  return useMemo(() => listEnterableSpaces(probes).map((descriptor) => descriptor.id), [probes])
}

/**
 * 「这个空间此刻被门挡着吗」的查询器（引用随两个真值投影变，可直接进 selector 依赖）。
 *
 * 给**列表与卡片**用：它们不过滤数据，只需要在门关着时打一枚徽标并指路。
 */
export function useClosedSpaceRuntimeGateResolver(): (
  space: WorkspaceSpaceKind
) => Nullable<ClosedSpaceRuntimeGate> {
  const probes = useSpaceRuntimeGateProbes()
  return useMemo(() => (space) => resolveClosedSpaceRuntimeGate(space, probes), [probes])
}

/** 入口里**受门控**的那一档（切换器的 `enabledGatedSpaces` 入参）。 */
export function useEnabledGatedWorkspaceSpaces(): readonly WorkspaceSpaceKind[] {
  const probes = useSpaceRuntimeGateProbes()
  return useMemo(
    () =>
      listEnterableSpaces(probes)
        .filter((descriptor) => descriptor.availability === 'gated')
        .map((descriptor) => descriptor.id),
    [probes]
  )
}
