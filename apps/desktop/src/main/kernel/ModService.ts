import { Log } from '@velaros-ai/core'
import type { KernelModPackDescriptor } from '@velaros-ai/kernel-client'

import type {
  DesktopAgentModOverview,
  DesktopAgentModPackSummary,
  DesktopAgentModRuntime,
} from './AgentModRuntime'
import { DesktopAgentModPackProvidesId } from './AgentModRuntime'
import type { DesktopKernelRuntime } from './Runtime'

type DesktopModPack = KernelModPackDescriptor

/** 一个 pack 在设置页的四态：加载 / 部分加载 / 拒载 / 未装载（含被停用）。 */
type DesktopModStatus = 'active' | 'partial' | 'rejected' | 'inactive'

interface DesktopModPackView {
  id: string
  kind: DesktopModPack['kind']
  version: string
  enabled: boolean
  provides: readonly string[]
  specifier: string
  /** 该 pack 是否属 Agent 轴（provides 含 `velaros.agent`）。 */
  agentAxis: boolean
  status: DesktopModStatus
  /** 已落地的贡献轴。 */
  activeAxes: readonly string[]
  /** 宿主无落点被裁剪的轴（partial 的原因）。 */
  absentAxes: readonly string[]
  /** 已装载但 Desktop 还没接到消费面的轴。 */
  unroutedAxes: readonly string[]
  contributionCount: number
  /** 拒载 / 跳过原因（可读诊断正文）。 */
  reasons: readonly string[]
}

interface DesktopModOverview {
  /** Kernel 可达且 pack 清单读到了。 */
  kernelAvailable: boolean
  /** Kernel 不可达或 Agent 轴未装载时的降级说明。 */
  degradedReason: Nullable<string>
  packs: readonly DesktopModPackView[]
  /** 只随包不经 Kernel 的 mod（内置轴 mod 恒加载）。 */
  bundled: readonly DesktopModPackView[]
  generation: number
}

function toBundledView(summary: DesktopAgentModPackSummary): DesktopModPackView {
  return {
    id: summary.modId,
    kind: 'system',
    version: summary.version,
    enabled: true,
    provides: [DesktopAgentModPackProvidesId],
    specifier: summary.origin,
    agentAxis: true,
    status: summary.status === 'rejected' ? 'rejected' : summary.status,
    activeAxes: summary.activeAxes,
    absentAxes: summary.absentAxes,
    unroutedAxes: summary.unroutedAxes,
    contributionCount: summary.contributionCount,
    reasons: summary.reasons,
  }
}

function toPackView(
  pack: DesktopModPack,
  summary: LooseOptional<DesktopAgentModPackSummary>
): DesktopModPackView {
  const agentAxis = pack.provides.includes(DesktopAgentModPackProvidesId)
  const base = {
    id: pack.id,
    kind: pack.kind,
    version: pack.version,
    enabled: pack.enabled,
    provides: pack.provides,
    specifier: pack.specifier,
    agentAxis,
  }
  if (!summary) return {
      ...base,
      status: 'inactive',
      activeAxes: [],
      absentAxes: [],
      unroutedAxes: [],
      contributionCount: 0,
      reasons: [],
    }
  return {
    ...base,
    status: summary.status === 'rejected' ? 'rejected' : summary.status,
    activeAxes: summary.activeAxes,
    absentAxes: summary.absentAxes,
    unroutedAxes: summary.unroutedAxes,
    contributionCount: summary.contributionCount,
    reasons: summary.reasons,
  }
}

/**
 * mod 门面。
 *
 * 两级注册机在产品面收成一条视图：第一级（Kernel ModStore）负责 pack 的安装/启停/发现，
 * 第二级（Agent 领域 Loader）负责领域轴的装载结果。设置页只认这一份合并视图。
 */
class DesktopModService {
  private readonly log = Log.tag('DesktopModService')

  public constructor(
    private readonly kernelRuntime: DesktopKernelRuntime,
    private readonly agentModRuntime: DesktopAgentModRuntime
  ) {}

  /** Kernel 报上来的原始 pack 清单；Kernel 不可达时返回空清单并留降级原因。 */
  public async listPacks(): Promise<{ packs: readonly DesktopModPack[]; error: Nullable<string> }> {
    try {
      const response = await this.kernelRuntime.client.listMods()
      return { packs: response.packs, error: null }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.log.warn('mods.list_failed', { error: message })
      return { packs: [], error: message }
    }
  }

  /** 设置页视图：Kernel pack 清单 × Agent 轴装载报告。 */
  public async getOverview(): Promise<DesktopModOverview> {
    const { packs, error } = await this.listPacks()
    const agent = this.agentModRuntime.getOverview()
    const summaries = new Map(agent.mods.map((summary) => [summary.modId, summary]))
    const packIds = new Set(packs.map((pack) => pack.id))
    return {
      kernelAvailable: error === null,
      degradedReason: error ?? agent.degradedReason,
      packs: packs.map((pack) => toPackView(pack, summaries.get(pack.id))),
      bundled: agent.mods
        .filter((summary) => !packIds.has(summary.modId))
        .map((summary) => toBundledView(summary)),
      generation: agent.generation,
    }
  }

  /**
   * 启停一个 pack。
   *
   * 启停只改 Kernel ModStore 的持久状态；领域轴的装载/摘除要等下一次装载，
   * 因此 `reloadRequired` 一路透到 UI，不在这里假装热生效。
   */
  public async setEnabled(
    id: string,
    enabled: boolean
  ): Promise<{ ok: boolean; reloadRequired: boolean }> {
    const response = await this.kernelRuntime.client.setModEnabled(id, enabled)
    // 停用即刻摘除本进程内的领域贡献；数据按孤儿保全语义保留（蓝图 §3.7）。
    if (!enabled) this.agentModRuntime.deactivate(id)
    return { ok: response.ok, reloadRequired: response.reloadRequired }
  }

  public async installFromDirectory(
    directory: string
  ): Promise<{ pack: DesktopModPack; reloadRequired: boolean }> {
    const response = await this.kernelRuntime.client.installModFromDirectory(directory)
    return { pack: response.pack, reloadRequired: response.reloadRequired }
  }

  /** Kernel 启动后的一次性装载：pack 清单 → Agent 领域 Loader。 */
  public async assembleAgentAxis(): Promise<DesktopAgentModOverview> {
    const { packs, error } = await this.listPacks()
    if (error !== null) return this.agentModRuntime.assembleWithoutKernel(error)
    return this.agentModRuntime.assemble({ packs })
  }
}

export { DesktopModService }
export type { DesktopModOverview, DesktopModPack, DesktopModPackView, DesktopModStatus }
