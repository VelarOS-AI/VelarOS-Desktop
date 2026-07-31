import type {
  AgentModActivationStatus,
  AgentModHostProfile,
  AgentModPackDescriptorLike,
  AgentModPackReader,
  AgentModRegistrySnapshot,
  AgentModSeamDispatcher,
  ExecutionModeDescriptor,
  PromptSegmentDefinition,
} from '@velaros-ai/agent'
import {
  AgentModLoader,
  assembleAgentMods,
  BuiltinAgentModId,
  projectAgentModExecutionModes,
  projectAgentModPromptSegments,
  projectAgentModSpaces,
  projectAgentModToolCategories,
  projectAgentModTurnContextSources,
} from '@velaros-ai/agent'
import type {
  AgentModContributionAxisName,
  AgentModDiagnostic,
  AgentModSpaceContribution,
  AgentModTurnContextSourceContribution,
} from '@velaros-ai/agent/protocol'
import type { ToolCategoryDefinition } from '@velaros-ai/core/types'
import { GameModId } from '@velaros-ai/game/composition'

import type { ModSkillContributionRecord } from '../agent/skills/ModSkillProvider'
import type { ModSubAgentTypeContributionRecord } from '../agent/sub-agents/ModSubAgentTypeProvider'
import type { ModToolContributionRecord } from '../tools/ModToolProvider'

/**
 * 两级注册机的宿主侧接缝（Desktop）。
 *
 * 第一级本地 pack store 只报窄 pack 描述符；本模块把它折算成 Agent 领域候选包，
 * 交给 `@velaros-ai/agent` 的领域 Loader 装载，再把注册表投影喂给 Desktop
 * 既有的装配入口（工具注册表 / 提示词段注册表 / 技能仓库 / 子 agent 类型表）。
 *
 * 三条设计约束：
 *  1. **零 Electron、零 Desktop 运行时依赖**：落点全部经 {@link DesktopAgentModSinks}
 *     回调注入，本文件因此可被 bun 直驱当构造级探针跑。
 *  2. **内置行为零变化**：随包官方 mod（`velaros.agent.builtin`）恒加载，但它的贡献
 *     Desktop 早已直连消费（`tools/collections/builtin` 等），所以只有 **pack 贡献**
 *     才会经 sink 二次落地——内置载荷绝不重复注册。
 *  3. **优雅降级**：pack 清单读不动 / 零 pack 时只装 builtin，装配链照常起。
 */

/** Desktop 自报支持全部九轴落点：内置 mod 因此恒为 `active` 而非 `partial`。 */
const DesktopAgentModSupportedAxes: readonly AgentModContributionAxisName[] = [
  'tools',
  'toolCategories',
  'promptSegments',
  'skills',
  'spaces',
  'subAgentTypes',
  'turnContextSources',
  'executionModes',
  'hooks',
]

/**
 * 尚未接到 live 消费面的轴。
 *
 * 内置 mod 的这些贡献 Desktop 早已直连消费（类别表 / 执行模式表随包常量），
 * 但**外部 pack** 的同轴贡献目前无处落地：空间与 turn-context 源仍是 Desktop 硬编码枚举。
 * 声明支持是为了让内置 mod 保持 active；pack 一旦贡献这些轴，装配层补
 * `desktop.mod.axis-unrouted` 诊断在设置页显式告知，绝不静默吞掉。
 *
 * `skills`（P5 首刀 → `AgentSkillRepository` 的 mod 供应方）与 `subAgentTypes`
 * （P5 第二波 → 子 agent 类型表的 mod 供应方）已接线，因此不在本表。
 */
const DesktopAgentModUnroutedAxes: ReadonlySet<AgentModContributionAxisName> = new Set([
  'toolCategories',
  'executionModes',
  'spaces',
  'turnContextSources',
])

/** Agent 轴 pack 的 provides 令牌（与 `AgentCapability` 同值）。 */
const DesktopAgentModPackProvidesId = 'velaros.agent'

interface DesktopAgentModHostVersions {
  /** 对 `engines.velaros`：Kernel module API 兼容轴。 */
  velarosVersion: string
  /** 对 `engines.agent`：Agent capability API 兼容轴。 */
  agentApiVersion: string
  /** 对 `engines.shell.desktop`：产品壳兼容第二轴。 */
  shellVersion: string
}

function createDesktopAgentModHostProfile(
  versions: DesktopAgentModHostVersions
): AgentModHostProfile {
  return {
    hostId: 'desktop',
    velarosVersion: versions.velarosVersion,
    agentApiVersion: versions.agentApiVersion,
    shellId: 'desktop',
    shellVersion: versions.shellVersion,
    supportedAxes: DesktopAgentModSupportedAxes,
    // P5 三波开闸：唯一安装器就位后，marketplace-signed 的信任由**安装期 Ed25519 验签 + list 期复验**
    // 背书（storage/kernel/AgentModPackStore：验签失败拒装 / 隔离，不静默降级），local-dev 走原地登记。
    // 三级全放行，宿主门只校验信任级枚举，签名门的实处在安装器（见 ModSignature.ts）。
    allowedTrustLevels: ['bundled-official', 'marketplace-signed', 'local-dev'],
  }
}

/**
 * 投影落点：装配层把 Desktop 既有注册面包成回调交进来。
 *
 * 只列真接得住的四轴（工具注册表 / 提示词段注册表 / 技能库 / 子 agent 类型表）；其余轴见
 * {@link DesktopAgentModUnroutedAxes}，接住之前只报诊断不假装落地。
 *
 * 落点可以**回一批诊断**（如「声明了技能但没给绑定」）：轴的落地细节归各消费面裁，
 * 但用户必须在 mod 注册表页看得见结论——因此诊断沿原路回到 overview，不留在消费面自娱自乐。
 */
interface DesktopAgentModSinks {
  /** 回本次落地诊断（声明缺绑定 / 声明了未注册的工具类别被兜底归类）。 */
  tools?(records: readonly ModToolContributionRecord[]): readonly AgentModDiagnostic[]
  promptSegments?(segments: readonly PromptSegmentDefinition[]): void
  /** 回本次落地诊断（声明缺绑定 / role 档降级 / 与本地文件技能重名被盖住）。 */
  skills?(records: readonly ModSkillContributionRecord[]): readonly AgentModDiagnostic[]
  /** 回本次落地诊断（内置类型重名 / 缺 description / 越权字段被剥 / 与本地文件 agent 重名被盖住）。 */
  subAgentTypes?(
    records: readonly ModSubAgentTypeContributionRecord[]
  ): readonly AgentModDiagnostic[]
}

interface DesktopAgentModPackSummary {
  modId: string
  version: string
  displayName: string
  /** pack 目录或 bundled 标识。 */
  origin: string
  source: 'bundled' | 'pack'
  trust: string
  status: AgentModActivationStatus | 'rejected'
  /** 已落地的贡献轴。 */
  activeAxes: readonly AgentModContributionAxisName[]
  /** 宿主无落点、被裁剪掉的轴（partial 的原因）。 */
  absentAxes: readonly AgentModContributionAxisName[]
  /** 声明了、但 Desktop v1 还没接到 live 消费面的轴。 */
  unroutedAxes: readonly AgentModContributionAxisName[]
  contributionCount: number
  /** 拒载原因（可读诊断正文）。 */
  reasons: readonly string[]
}

interface DesktopAgentModOverview {
  generation: number
  /** 已完成一次装载。 */
  assembled: boolean
  /** 装载降级的原因（pack 清单读不动等）；为空表示装载正常。 */
  degradedReason: Nullable<string>
  mods: readonly DesktopAgentModPackSummary[]
  diagnostics: readonly AgentModDiagnostic[]
}

interface DesktopAgentModProjection {
  /**
   * 工具轴投影**保留贡献者身份**（modId + 声明 + 绑定），不用上游 `projectAgentModTools()`——
   * 那支只回 `name → VelaTool`，`categoryId` / `residentInSpaces` 这些**只有 manifest 说得清**
   * 的事实一并丢失。真机后果是 game 六件套全落进 `general`（shared scope），空间隔离与会话级
   * 类别授权对它们同时失效。理由与 skills / subAgentTypes 两轴一字不差。
   */
  tools: readonly ModToolContributionRecord[]
  toolCategories: Readonly<Record<string, ToolCategoryDefinition>>
  promptSegments: readonly PromptSegmentDefinition[]
  /**
   * 技能轴投影**保留贡献者身份**（modId + 声明 + 绑定），不用上游
   * `projectAgentModSkills()`——那支只回运行态载荷，modId 与声明一并丢失，
   * 而「这条技能来自哪个 mod」正是来源标注、重名裁决与诊断的必需事实。
   */
  skills: readonly ModSkillContributionRecord[]
  /**
   * 子 agent 类型轴投影同样**保留贡献者身份**（理由与技能轴一字不差：上游
   * `projectAgentModSubAgentTypes()` 只回运行态载荷，modId 与声明一并丢失，
   * 而声明才是身份权威、modId 才是来源标注与重名诊断的必需事实）。
   */
  subAgentTypes: readonly ModSubAgentTypeContributionRecord[]
  executionModes: readonly ExecutionModeDescriptor[]
  spaces: readonly AgentModSpaceContribution[]
  turnContextSources: readonly AgentModTurnContextSourceContribution[]
}

/** 按 mod 归属把快照劈成「内置」与「pack」两半（内置贡献 Desktop 已直连，不重复落地）。 */
function partitionSnapshotByOwner(
  snapshot: AgentModRegistrySnapshot,
  keep: (modId: string) => boolean
): AgentModRegistrySnapshot {
  return {
    generation: snapshot.generation,
    tools: snapshot.tools.filter((record) => keep(record.modId)),
    toolCategories: snapshot.toolCategories.filter((record) => keep(record.modId)),
    promptSegments: snapshot.promptSegments.filter((record) => keep(record.modId)),
    skills: snapshot.skills.filter((record) => keep(record.modId)),
    spaces: snapshot.spaces.filter((record) => keep(record.modId)),
    subAgentTypes: snapshot.subAgentTypes.filter((record) => keep(record.modId)),
    turnContextSources: snapshot.turnContextSources.filter((record) => keep(record.modId)),
    executionModes: snapshot.executionModes.filter((record) => keep(record.modId)),
    hooks: snapshot.hooks.filter((record) => keep(record.modId)),
  }
}

function projectAgentModSnapshot(snapshot: AgentModRegistrySnapshot): DesktopAgentModProjection {
  return {
    tools: snapshot.tools,
    toolCategories: projectAgentModToolCategories(snapshot),
    promptSegments: projectAgentModPromptSegments(snapshot),
    skills: snapshot.skills,
    subAgentTypes: snapshot.subAgentTypes,
    executionModes: projectAgentModExecutionModes(snapshot),
    spaces: projectAgentModSpaces(snapshot),
    turnContextSources: projectAgentModTurnContextSources(snapshot),
  }
}

/** 该 mod 声明了哪些「Desktop v1 还接不住」的轴。 */
function listUnroutedAxes(
  modId: string,
  axes: readonly AgentModContributionAxisName[]
): readonly AgentModContributionAxisName[] {
  const routedByOfficialGameAdapter = new Set<AgentModContributionAxisName>([
    'toolCategories',
    'spaces',
    'turnContextSources',
  ])
  return axes.filter(
    (axis) =>
      DesktopAgentModUnroutedAxes.has(axis) &&
      !(modId === GameModId && routedByOfficialGameAdapter.has(axis))
  )
}

/**
 * Desktop 的 Agent mod 运行时。
 *
 * Loader 在构造期就位（`seams` / `registry` 立即可注入装配链），`assemble()` 才做 IO：
 * 装配顺序因此与存储读取解耦——先接好线，warmup 期再把 pack 装进同一个 Loader。
 */
class DesktopAgentModRuntime {
  public readonly loader: AgentModLoader

  private readonly host: AgentModHostProfile
  private readonly reader: AgentModPackReader
  private readonly hostDiagnostics: AgentModDiagnostic[] = []
  private sinks: DesktopAgentModSinks = {}
  private assembled = false
  private degradedReason: Nullable<string> = null

  public constructor(options: {
    versions: DesktopAgentModHostVersions
    /** pack 目录读取端口（IO 全注入；缺省实现住 storage 层）。 */
    reader: AgentModPackReader
    onDiagnostic?: (diagnostic: AgentModDiagnostic) => void
  }) {
    this.host = createDesktopAgentModHostProfile(options.versions)
    this.reader = options.reader
    this.loader = new AgentModLoader({
      host: this.host,
      ...(options.onDiagnostic ? { onDiagnostic: options.onDiagnostic } : {}),
    })
  }

  /**
   * 绑定投影落点。
   *
   * 与构造分离是因为落点（工具注册表 / 提示词段注册表）要等执行 runtime 装配完才存在，
   * 而 Loader 的 seam 派发器必须在装配**之前**就位。
   */
  public bindSinks(sinks: DesktopAgentModSinks): void {
    this.sinks = sinks
  }

  /** 拦截 seam 派发器：构造期即可注入 ContextBuilder / ExecutionService。 */
  public get seams(): AgentModSeamDispatcher {
    return this.loader.seams
  }

  /** Synchronous activation truth for policy, context and shell gates. */
  public isModActive(modId: string): boolean {
    return this.loader
      .getReport()
      .activated.some(
        (state) =>
          state.modId === modId && (state.status === 'active' || state.status === 'partial')
      )
  }

  /**
   * 装载一批本地 pack（内置 mod 恒加载）。
   *
   * `packs` 缺省或为空即只装 builtin：零 pack 时 Desktop 行为与旧直连逐项一致。
   */
  public async assemble(
    input: { packs?: readonly AgentModPackDescriptorLike[] } = {}
  ): Promise<DesktopAgentModOverview> {
    const packs = (input.packs ?? []).filter((pack) =>
      pack.provides.includes(DesktopAgentModPackProvidesId)
    )
    await assembleAgentMods({
      host: this.host,
      loader: this.loader,
      ...(packs.length > 0 ? { packs, reader: this.reader } : {}),
    })
    this.assembled = true
    this.applyProjection()
    return this.getOverview()
  }

  /** pack 清单读不动时的降级留痕：只装 builtin，装配链照常起。 */
  public async assembleDegraded(reason: string): Promise<DesktopAgentModOverview> {
    this.degradedReason = reason
    return this.assemble()
  }

  /**
   * 增量装载一个 pack（启用 / 安装的当场生效路径）。
   *
   * Loader 的 `load()` 在既有注册表之上追加，因此这里只喂这一个 pack、显式关掉 bundled，
   * 已激活的 mod 不会被重复注册。返回是否真的进了激活表——没进（拒载 / 不含 Agent 轴）
   * 由调用方回落「重启后生效」提示。
   */
  public async activatePack(pack: AgentModPackDescriptorLike): Promise<boolean> {
    if (!pack.provides.includes(DesktopAgentModPackProvidesId)) return false
    await assembleAgentMods({
      host: this.host,
      loader: this.loader,
      bundled: [],
      packs: [pack],
      reader: this.reader,
    })
    this.assembled = true
    this.applyProjection()
    return this.loader.getReport().activated.some((state) => state.origin === pack.specifier)
  }

  /** 停用一个 mod：贡献摘除，持久化数据按孤儿保全语义保留。 */
  public deactivate(modId: string): boolean {
    const removed = this.loader.deactivate(modId)
    if (removed) this.applyProjection()
    return removed
  }

  public getOverview(): DesktopAgentModOverview {
    const report = this.loader.getReport()
    const rejectedReasons = new Map<string, string[]>()
    for (const rejection of report.rejected) {
      const key = rejection.modId ?? rejection.origin
      const reasons = rejection.diagnostics.map((diagnostic) => diagnostic.message)
      rejectedReasons.set(key, [...(rejectedReasons.get(key) ?? []), ...reasons])
    }

    const mods: DesktopAgentModPackSummary[] = report.activated.map((state) => ({
      modId: state.modId,
      version: state.version,
      displayName: state.modId,
      origin: state.origin,
      source: state.source,
      trust: state.trust,
      status: state.status,
      activeAxes: state.activeAxes,
      absentAxes: state.absentAxes,
      unroutedAxes:
        state.modId === BuiltinAgentModId ? [] : listUnroutedAxes(state.modId, state.activeAxes),
      contributionCount: state.contributionCount,
      reasons: [],
    }))
    for (const rejection of report.rejected) {
      mods.push({
        modId: rejection.modId ?? rejection.origin,
        version: '',
        displayName: rejection.modId ?? rejection.origin,
        origin: rejection.origin,
        source: 'pack',
        trust: '',
        status: 'rejected',
        activeAxes: [],
        absentAxes: [],
        unroutedAxes: [],
        contributionCount: 0,
        reasons: rejection.diagnostics.map((diagnostic) => diagnostic.message),
      })
    }

    return {
      generation: report.generation,
      assembled: this.assembled,
      degradedReason: this.degradedReason,
      mods,
      diagnostics: [...report.diagnostics, ...this.hostDiagnostics],
    }
  }

  /** 内置贡献 Desktop 已直连消费；只有 pack 贡献经 sink 落地（等价性由构造级探针把守）。 */
  public projectPackContributions(): DesktopAgentModProjection {
    return projectAgentModSnapshot(
      partitionSnapshotByOwner(this.loader.snapshot(), (modId) => modId !== BuiltinAgentModId)
    )
  }

  /** 内置 mod 那一半投影：与旧直连逐项等价，探针据此断言载荷对象同一性。 */
  public projectBuiltinContributions(): DesktopAgentModProjection {
    return projectAgentModSnapshot(
      partitionSnapshotByOwner(this.loader.snapshot(), (modId) => modId === BuiltinAgentModId)
    )
  }

  private applyProjection(): void {
    const projection = this.projectPackContributions()
    this.recordUnroutedAxes()
    // 逐轴隔离：一个轴的落地失败（如工具名撞上 Desktop 原生工具）只废掉该轴并留诊断，
    // 不牵连其余轴，也不把整次装载拖成失败。
    this.applyAxis('tools', () => {
      // 落点回的诊断并入 overview：轴接住了不等于每条贡献都落了地，差额必须可见。
      this.hostDiagnostics.push(...(this.sinks.tools?.(projection.tools) ?? []))
    })
    this.applyAxis('promptSegments', () => this.sinks.promptSegments?.(projection.promptSegments))
    this.applyAxis('skills', () => {
      // 落点回的诊断并入 overview：轴接住了不等于每条贡献都落了地，差额必须可见。
      this.hostDiagnostics.push(...(this.sinks.skills?.(projection.skills) ?? []))
    })
    this.applyAxis('subAgentTypes', () => {
      this.hostDiagnostics.push(...(this.sinks.subAgentTypes?.(projection.subAgentTypes) ?? []))
    })
  }

  private applyAxis(axis: AgentModContributionAxisName, apply: () => void): void {
    try {
      apply()
    } catch (error) {
      this.hostDiagnostics.push({
        code: 'desktop.mod.axis-landing-failed',
        message: `${axis} 轴投影落地失败，该轴本次不生效：${
          error instanceof Error ? error.message : String(error)
        }`,
        path: `contributes.${axis}`,
      })
    }
  }

  /** 外部 pack 贡献了 Desktop 还接不住的轴：留可读诊断，绝不静默吞掉。 */
  private recordUnroutedAxes(): void {
    this.hostDiagnostics.length = 0
    for (const state of this.loader.getReport().activated) {
      if (state.modId === BuiltinAgentModId) continue
      for (const axis of listUnroutedAxes(state.modId, state.activeAxes)) {
        this.hostDiagnostics.push({
          code: 'desktop.mod.axis-unrouted',
          message: `mod「${state.modId}」的 ${axis} 轴已装载，但 Desktop 目前没有把该轴接到消费面，本次不生效。`,
          path: `contributes.${axis}`,
          modId: state.modId,
          origin: state.origin,
        })
      }
    }
  }
}

export {
  createDesktopAgentModHostProfile,
  DesktopAgentModPackProvidesId,
  DesktopAgentModRuntime,
  DesktopAgentModSupportedAxes,
  DesktopAgentModUnroutedAxes,
}
export type {
  DesktopAgentModHostVersions,
  DesktopAgentModOverview,
  DesktopAgentModPackSummary,
  DesktopAgentModProjection,
  DesktopAgentModSinks,
}
