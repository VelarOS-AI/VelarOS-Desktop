import { toNullable } from '@velaros-ai/core'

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
 * shared 层只声明「要问什么」，装配层接「谁来答」（mod 装载器 / ConfigService）。
 * 反过来把服务塞进 shared 会让 renderer 也被迫认识 main 的对象图，而 renderer 恰恰
 * 只能拿到这些真值的投影。
 */
export interface SpaceRuntimeGateProbes {
  /** Agent 领域 mod 是否已激活（active / partial 都算开）。 */
  isAgentModActive: (modId: string) => boolean
  /** `system.advancedRuntime` 下的布尔开关是否为真。 */
  isAdvancedRuntimeFlagEnabled: (
    flag: Extract<SpaceRuntimeGate, { kind: 'advanced-runtime-flag' }>['flag']
  ) => boolean
}

/**
 * 门关着时的**可执行**补救：敲哪条命令 / 去界面哪一页开。
 *
 * 界面轴刻意可缺席（`null`）：不是每道门都有出厂可达的界面入口，而**指一条死路比不指路更坏**
 * ——调用方会照着导航、命令回成功、界面什么都没发生，然后把"门还关着"误判成别的毛病。
 * 缺席时 `command` 就是唯一路径，这也是本文件对「诊断必须指向自救动作」（§2.7）的落法。
 */
export interface SpaceRuntimeGateRemedy {
  /** 一条能直接复制执行的 headless 命令。 */
  command: string
  /** 同一件事的界面路径；出厂不可达时为 null。 */
  settingsPath: Nullable<string>
  /** 打开那一页的 headless 命令（自驱要截图自证时用）；界面不可达时为 null。 */
  settingsCommand: Nullable<string>
}

export type SpaceRuntimeGateReasonCode = 'mod-disabled' | 'runtime-flag-disabled'

/** 「这个空间此刻能不能真的干活」的完整结论——可直接进命令返回体。 */
export interface SpaceRuntimeAvailability {
  space: WorkspaceSpaceKind
  available: boolean
  /** 机读原因码；开着时为 null。 */
  reasonCode: Nullable<SpaceRuntimeGateReasonCode>
  /** 人读原因；开着时为 null。 */
  reason: Nullable<string>
  remedy: Nullable<SpaceRuntimeGateRemedy>
}

const HookCli = 'node scripts/tools/velar-hooks.mjs'

function describeClosedGate(gate: SpaceRuntimeGate): {
  reasonCode: SpaceRuntimeGateReasonCode
  reason: string
  remedy: SpaceRuntimeGateRemedy
} {
  if (gate.kind === 'agent-mod')
    return {
      reasonCode: 'mod-disabled',
      reason: `agent mod "${gate.modId}" is not active, so this space gets zero tools.`,
      remedy: {
        command: `${HookCli} mod enable ${gate.modId}`,
        // 是否有普通用户可达的页面由 descriptor 声明：Browser 这类隐藏内置 Mod 留空，
        // Agent Engines 这类用户管理 Mod 则直接指向 Mods 页，不能一概编一条死路或一概不指路。
        settingsPath: toNullable(gate.settingsPath),
        settingsCommand: toNullable(gate.settingsCommand),
      },
    }

  // 只带这一个键的补丁就够：`config_op patch` 对嵌套块是**深合并**，`advancedRuntime` 里
  // 没提到的兄弟键（runProfileOverride / permissionConfirmationMode …）原样保留。
  // 这里曾经写成"先 get 回整块、手改、再回写"的两行 + `…` 占位符——那不是一条命令：照抄第一行
  // 会被 `#` 后的注释污染成多余位置参数，照抄第二行会在 CLI 的 JSON.parse 上炸 SyntaxError。
  // 契约（{@link SpaceRuntimeGateRemedy.command}）要的是**能直接复制执行**的一条，宁可先把
  // 合并语义修对，也不给一条抄下来就报错的"补救"。
  return {
    reasonCode: 'runtime-flag-disabled',
    reason: `system.advancedRuntime.${gate.flag} is off, so sessions in this space are created but never run.`,
    remedy: {
      command: `${HookCli} config patch --key system --json '{"advancedRuntime":{"${gate.flag}":true}}'`,
      settingsPath: 'Settings → System → Advanced runtime',
      settingsCommand: `${HookCli} navigate --page settings --tab system`,
    },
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
    remedy: null,
  }
  const gate = getSpaceDescriptor(space).runtimeGate
  if (!gate) return openVerdict

  const open =
    gate.kind === 'agent-mod'
      ? probes.isAgentModActive(gate.modId)
      : probes.isAdvancedRuntimeFlagEnabled(gate.flag)
  return open ? openVerdict : { space, available: false, ...describeClosedGate(gate) }
}

/**
 * 门关着时的**窄裁决**：挡着没有、被哪道门挡、去界面哪一页开。
 *
 * 列表项/卡片这类消费者只需要这三格：它们要画一枚徽标 + 一句指路，扛整份
 * {@link SpaceRuntimeAvailability}（含 headless 命令与人读长句）会让值比较的等价判定跟着变宽，
 * 而那正是低频切片赖以隔离高频重渲染的东西。
 */
export interface ClosedSpaceRuntimeGate {
  space: WorkspaceSpaceKind
  reasonCode: SpaceRuntimeGateReasonCode
  /** 界面补救路径；出厂不可达时为 null（那时只有 headless 命令一条路，界面不指死路）。 */
  settingsPath: Nullable<string>
}

/** 门开着（或本就无门）时返回 null；关着时给窄裁决。判据仍是 {@link resolveSpaceRuntimeAvailability}。 */
export function resolveClosedSpaceRuntimeGate(
  space: WorkspaceSpaceKind,
  probes: SpaceRuntimeGateProbes
): Nullable<ClosedSpaceRuntimeGate> {
  const availability = resolveSpaceRuntimeAvailability(space, probes)
  if (availability.available || !availability.reasonCode) return null

  return {
    space,
    reasonCode: availability.reasonCode,
    settingsPath: availability.remedy?.settingsPath ?? null,
  }
}

/**
 * 此刻能被用户**新建**的空间——产品入口（启动页、「添加工作区」菜单）的唯一取数口。
 *
 * 判据是两条声明的合取，不是一条：`availability` 答「默认出不出现在入口」（静态档），
 * `runtimeGate` 答「此刻它到底跑不跑得起来」（动态态）。四种组合都要有定论：
 *  - `default` 且无门 → 恒列（system / project / browser）；
 *  - `default` 但门关着 → 不列：一个建出来就跑不了的入口比没有入口更坏；
 *  - `gated` 且门开着 → 列（「启用才可见」）；
 *  - `gated` 且**没写门** → 不列：声明说它不默认出现，却没有任何开关能打开它，那是注册错误，
 *    此处按声明取信而不是替它猜一个门。
 *
 * **入口 ≠ 数据面**：本函数只答「能不能新建」。已存在会话的可见性一律走 {@link spaceRegistry.list}
 * 全集——启用门是可用性门，关门只该拒绝「跑」，不该让存量 folder 从界面上蒸发。
 */
export function listEnterableSpaces(
  probes: SpaceRuntimeGateProbes
): readonly SpaceDescriptor[] {
  return spaceRegistry
    .list()
    .filter(
      (descriptor) =>
        (descriptor.availability === 'default' || !!descriptor.runtimeGate) &&
        resolveSpaceRuntimeAvailability(descriptor.id, probes).available
    )
}
