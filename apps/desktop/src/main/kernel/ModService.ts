import { Log } from '@velaros-ai/core'

import type {
  DesktopAgentModPackRecord,
  DesktopAgentModPackStore,
} from '../storage/kernel/AgentModPackStore'

import type {
  DesktopAgentModOverview,
  DesktopAgentModPackSummary,
  DesktopAgentModRuntime,
} from './AgentModRuntime'
import { DesktopAgentModPackProvidesId } from './AgentModRuntime'

type DesktopModPack = DesktopAgentModPackRecord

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
  /** 本地 pack 清单读到了。 */
  registryAvailable: boolean
  /** 清单不可读或 Agent 轴未装载时的降级说明。 */
  degradedReason: Nullable<string>
  packs: readonly DesktopModPackView[]
  /** 只随包不经注册表的 mod（内置轴 mod 恒加载）。 */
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
 * 单 owner（kernel-contract §15.1 原则三）：pack 的发现 / 启停 / 安装住本地
 * {@link DesktopAgentModPackStore}，领域轴的装载结果住 Agent 领域 Loader。
 * 两级注册机语义不变，只是第一级从跨进程 Kernel ModStore 收回了本进程。
 */
class DesktopModService {
  private readonly log = Log.tag('DesktopModService')

  public constructor(
    private readonly packStore: DesktopAgentModPackStore,
    private readonly agentModRuntime: DesktopAgentModRuntime
  ) {}

  /** 本地 pack 清单；读不动时返回空清单并留降级原因。 */
  public async listPacks(): Promise<{ packs: readonly DesktopModPack[]; error: Nullable<string> }> {
    try {
      return { packs: await this.packStore.list(), error: null }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.log.warn('mods.list_failed', { error: message })
      return { packs: [], error: message }
    }
  }

  /** 设置页视图：本地 pack 清单 × Agent 轴装载报告。 */
  public async getOverview(): Promise<DesktopModOverview> {
    const { packs, error } = await this.listPacks()
    const agent = this.agentModRuntime.getOverview()
    const summaries = new Map(agent.mods.map((summary) => [summary.modId, summary]))
    const packIds = new Set(packs.map((pack) => pack.id))
    return {
      registryAvailable: error === null,
      degradedReason: error ?? agent.degradedReason,
      packs: packs.map((pack) => toPackView(pack, summaries.get(pack.id))),
      bundled: agent.mods
        .filter((summary) => !packIds.has(summary.modId))
        .map((summary) => toBundledView(summary)),
      generation: agent.generation,
    }
  }

  /**
   * 启停一个 pack：持久位先落盘，领域贡献当场生效。
   *
   * 进程内单 owner 后启停不再需要重启——停用即摘除贡献（数据按孤儿保全语义保留，
   * 蓝图 §3.7），启用即把该 pack 增量装进同一个 Loader。只有增量装载没成功
   * （pack 不在清单里 / 拒载）才回 `reloadRequired`，让用户重启走完整装载。
   */
  public async setEnabled(
    id: string,
    enabled: boolean
  ): Promise<{ ok: boolean; reloadRequired: boolean }> {
    const ok = await this.packStore.setEnabled(id, enabled)
    if (!enabled) {
      this.agentModRuntime.deactivate(id)
      return { ok, reloadRequired: false }
    }
    const { packs } = await this.listPacks()
    const pack = packs.find((candidate) => candidate.id === id)
    if (!pack) return { ok, reloadRequired: true }
    const activated = await this.agentModRuntime.activatePack(pack)
    return { ok, reloadRequired: !activated }
  }

  public async installFromDirectory(
    directory: string
  ): Promise<{ pack: DesktopModPack; reloadRequired: boolean }> {
    const pack = await this.packStore.installFromDirectory(directory)
    if (!pack.enabled) return { pack, reloadRequired: false }
    const activated = await this.agentModRuntime.activatePack(pack)
    return { pack, reloadRequired: !activated }
  }

  /** 启动后的一次性装载：本地 pack 清单 → Agent 领域 Loader。 */
  public async assembleAgentAxis(): Promise<DesktopAgentModOverview> {
    const { packs, error } = await this.listPacks()
    if (error !== null) return this.agentModRuntime.assembleDegraded(error)
    return this.agentModRuntime.assemble({ packs })
  }
}

export { DesktopModService }
export type { DesktopModOverview, DesktopModPack, DesktopModPackView, DesktopModStatus }
