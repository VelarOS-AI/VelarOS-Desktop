import type {
  AgentModActivationStatus,
  AgentModHookDispatcher,
  AgentModHostProfile,
  AgentModPackDescriptorLike,
  AgentModPackReader,
  AgentModRegistrySnapshot,
  AgentModSurfaceSnapshot,
  PromptSegmentDefinition,
} from '@velaros-ai/agent'
import {
  AgentModLoader,
  assembleAgentMods,
  BuiltinAgentModId,
  createAgentModSurfaceSnapshot,
  discoverAgentModPackages,
} from '@velaros-ai/agent'
import type { AgentModContributionAxisName, AgentModDiagnostic } from '@velaros-ai/agent/protocol'
import { AgentModContributionAxisNames } from '@velaros-ai/agent/protocol'
import { isEmpty } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { userFacingError } from '../../shared/errors/UserFacingError'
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

/**
 * 贡献轴 → Desktop 落点（**支持名单的唯一来源**）。
 *
 * 值是 {@link DesktopAgentModSinks} 的字段名，或 `'loader-seams'`（hooks 轴直接进 Loader 的
 * seam 派发器，不经 sink）。写错落点名即编译红——「宿主自称支持某轴」与「真有人接」因此
 * 不可能再分家。
 *
 * ## 为什么不再九轴全声明
 *
 * `supportedAxes` 不是礼貌用语，它驱动两条硬判定：Loader 用它算 `activeAxes`/`absentAxes`
 * （不支持的轴，贡献根本不进注册表），并且 `requiredAxes` 命中不支持的轴时**直接拒载**。
 * 声明九轴而只接七轴，等于把 `requiredAxes` 这道 fail-closed 门反过来用成了「保证残废激活」：
 * 一个 mod 把 `executionModes` 写进 requiredAxes 求保护，装完在注册表页看到绿色的「全部轴生效」，
 * 然后花一天 debug 自己的执行模式为什么不出现。
 *
 * 代价是随包内置轴 mod 会因 `executionModes` 掉进 `partial`——那是**如实**：它的执行模式确实
 * 不经 mod 轴落地（Desktop 直接引用 `@velaros-ai/agent` 的执行模式表），mod 轴这一份没有读者。
 * 宁可注册表页多一行「未接线轴」，也不要一个说谎的绿灯。
 */
const DesktopAgentModAxisSinkNames = {
  tools: 'tools',
  toolCategories: 'surface',
  promptSegments: 'promptSegments',
  skills: 'skills',
  spaces: 'surface',
  subAgentTypes: 'subAgentTypes',
  hooks: 'loader-seams',
} as const satisfies Partial<
  Record<AgentModContributionAxisName, keyof DesktopAgentModSinks | 'loader-seams'>
>

/** 真有落点的轴（由 {@link DesktopAgentModAxisSinkNames} 的键派生，顺序随协议闭集）。 */
const DesktopAgentModSupportedAxes: readonly AgentModContributionAxisName[] =
  AgentModContributionAxisNames.filter((axis) => axis in DesktopAgentModAxisSinkNames)

/**
 * 宿主还没接线的轴（闭集减去有落点的那批，同样派生、不手写第二份）。
 *
 * 这批轴的贡献会被 Loader 判为 `absentAxes` 裁掉，Desktop 再按 mod 记一条
 * `desktop.mod.axis-unrouted` 诊断——文档承诺的那套「未接线轴」提示由此产出。
 */
const DesktopAgentModUnroutedAxes: readonly AgentModContributionAxisName[] =
  AgentModContributionAxisNames.filter((axis) => !(axis in DesktopAgentModAxisSinkNames))

const DesktopAgentModUnroutedAxisSet: ReadonlySet<AgentModContributionAxisName> = new Set(
  DesktopAgentModUnroutedAxes
)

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
 * 完整 Surface 负责类别、空间、执行模式和上下文源的原子更新；带运行态载荷的轴再交给各自仓库。
 *
 * 落点可以**回一批诊断**（如「声明了技能但没给绑定」）：轴的落地细节归各消费面裁，
 * 但用户必须在 mod 注册表页看得见结论——因此诊断沿原路回到 overview，不留在消费面自娱自乐。
 */
/**
 * mod 设置分片（`mods.<modId>.*`）的读写端口——`ui.settings` 贡献轴的**下半身**。
 *
 * 上半身（声明 → 设置页控件 → 落盘）早就通了，缺的是这一跳：值写下去之后没有任何运行态读者，
 * 于是「用户能配置但无人消费」——一个面向第三方作者开放的死旋钮。本端口把分片按 mod 交到
 * 落点手上：读是**每次现取的只读快照**（不缓存，因此不需要额外的 change 事件；用户在设置页
 * 一改，下一次读到的就是新值），写只开给宿主自己的贡献级开关（见 `$` 保留键约定）。
 *
 * 为什么不做成「激活期一次性注入」：mod 的设置随时可能被用户拨动，快照一旦缓存就会与设置页
 * 分叉，那是把一个只写问题换成一个陈旧读问题。
 */
interface DesktopAgentModSettingsPort {
  /** 某 mod 的设置分片只读快照（现取现用，缺省为空对象）。 */
  read(modId: string): Readonly<Record<string, unknown>>
  /**
   * 分片写（只合并传入的键）。
   *
   * **宿主保留键以 `$` 开头**（如 `$contribution.skills.<id>.enabled`）：mod 作者声明的字段
   * 不允许用这个前缀（`ModUiSettings` 解析器当场拒绝并留诊断），因此两边不会撞键。
   */
  patch(modId: string, values: Readonly<Record<string, boolean | string | number>>): void
}

/** 落点拿得到的宿主端口集合（今天只有设置分片；新增端口一律走这里，别再各自去抓单例）。 */
interface DesktopAgentModLandingContext {
  modSettings: DesktopAgentModSettingsPort
}

interface DesktopAgentModSinks {
  /** 只读预检完整候选投影；冲突与契约错误必须在 live 注册表修改前抛出。 */
  prepare?(projection: DesktopAgentModProjection): void
  /** 一代完整 Surface；类别、空间、执行模式和上下文源必须一起更新。 */
  surface?(snapshot: AgentModSurfaceSnapshot): void
  /** 回本次落地诊断（声明缺绑定 / 声明了未注册的工具类别被兜底归类）。 */
  tools?(
    records: readonly ModToolContributionRecord[],
    surface: AgentModSurfaceSnapshot
  ): readonly AgentModDiagnostic[]
  promptSegments?(segments: readonly PromptSegmentDefinition[]): void
  /** 回本次落地诊断（声明缺绑定 / role 档降级 / 与本地文件技能重名被盖住）。 */
  skills?(
    records: readonly ModSkillContributionRecord[],
    context: DesktopAgentModLandingContext
  ): readonly AgentModDiagnostic[]
  /** 回本次落地诊断（内置类型重名 / 缺 description / 越权字段被剥 / 与本地文件 agent 重名被盖住）。 */
  subAgentTypes?(
    records: readonly ModSubAgentTypeContributionRecord[]
  ): readonly AgentModDiagnostic[]
}

interface DesktopAgentModPackSummary {
  modId: string
  version: string
  displayName: string
  /** manifest 的一句话说明与发布者；缺省为空串（注册表按空值收起该行，不显示占位）。 */
  description: string
  publisher: string
  /** pack 目录或 bundled 标识。 */
  origin: string
  source: 'bundled' | 'pack'
  trust: string
  /** 装载时由信封 `module.permissions` 盖章的申报权限。 */
  permissions: readonly string[]
  status: AgentModActivationStatus | 'rejected'
  /** 已落地的贡献轴。 */
  activeAxes: readonly AgentModContributionAxisName[]
  /** 宿主无落点、被裁剪掉的轴（partial 的原因）。 */
  absentAxes: readonly AgentModContributionAxisName[]
  /**
   * 缺席轴里「宿主尚未接线」的那一档（{@link DesktopAgentModUnroutedAxes} ∩ absentAxes）。
   *
   * 与 absentAxes 分开报是为了给 mod 作者一句有行动价值的话：不是你写错了轴名，是 Desktop
   * 还没接这根线，贡献今天不会生效。设置页据此显示「未接线轴」。
   */
  unroutedAxes: readonly AgentModContributionAxisName[]
  contributionCount: number
  /** 逐轴贡献条目数（只含真落地的轴）。注册表按「工具 6 · 空间 1」这样铺，不再只报一个总数。 */
  contributionsByAxis: Readonly<Partial<Record<AgentModContributionAxisName, number>>>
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
  surface: AgentModSurfaceSnapshot
  /**
   * 工具轴投影**保留贡献者身份**（modId + 声明 + 绑定），不用上游 `projectAgentModTools()`——
   * 那支只回 `name → VelaTool`，`categoryId` / `residentInSpaces` 这些**只有 manifest 说得清**
   * 的事实一并丢失。真机后果是领域工具全落进 `general`（shared scope），空间隔离与会话级
   * 类别授权对它们同时失效。理由与 skills / subAgentTypes 两轴一字不差。
   */
  tools: readonly ModToolContributionRecord[]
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
    surface: createAgentModSurfaceSnapshot(snapshot),
    tools: snapshot.tools,
    skills: snapshot.skills,
    subAgentTypes: snapshot.subAgentTypes,
  }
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
  private readonly hostRejections = new Map<string, DesktopAgentModPackSummary>()
  private readonly hostDiscoveries = new Map<
    string,
    { pack: AgentModPackDescriptorLike; diagnostics: readonly AgentModDiagnostic[] }
  >()
  private readonly landingContext: DesktopAgentModLandingContext
  private committedProjection: DesktopAgentModProjection
  private sinks: DesktopAgentModSinks = {}
  private assembled = false
  private degradedReason: Nullable<string> = null
  private projectionFailure: Nullable<string> = null

  public constructor(options: {
    versions: DesktopAgentModHostVersions
    /** pack 目录读取端口（IO 全注入；缺省实现住 storage 层）。 */
    reader: AgentModPackReader
    /**
     * mod 设置分片读写端口（缺省 = 空分片 + 写入丢弃）。
     *
     * 缺省实现刻意是**无声空实现**而不是抛错：探针与测试用不到设置也应当能装载，而真实
     * 装配一定注入 ConfigService 那一份。
     */
    modSettings?: DesktopAgentModSettingsPort
    onDiagnostic?: (diagnostic: AgentModDiagnostic) => void
  }) {
    this.host = createDesktopAgentModHostProfile(options.versions)
    this.reader = options.reader
    this.landingContext = {
      modSettings: options.modSettings ?? { read: () => ({}), patch: () => undefined },
    }
    this.loader = new AgentModLoader({
      host: this.host,
      ...(options.onDiagnostic ? { onDiagnostic: options.onDiagnostic } : {}),
    })
    this.committedProjection = this.projectPackContributions()
  }

  /** mod 设置分片的只读快照（`ui.settings` 落盘值的运行态读出口）。 */
  public readModSettings(modId: string): Readonly<Record<string, unknown>> {
    return this.landingContext.modSettings.read(modId)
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

  /** 标准 Hook 派发器：构造期即可注入 ContextBuilder / ExecutionService。 */
  public get hooks(): AgentModHookDispatcher {
    return this.loader.hooks
  }

  /** Synchronous activation truth for policy, context and shell gates. */
  public isModActive(modId: string): boolean {
    if (this.projectionFailure && modId !== BuiltinAgentModId) return false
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
    if (!this.isModActive(BuiltinAgentModId))
      await assembleAgentMods({ host: this.host, loader: this.loader })
    this.assembled = true
    if (this.projectionFailure) this.commitProjection(this.projectPackContributions())
    // 每个 pack 独立完成预检与提交：一份坏载荷不会把同批健康 pack 一起拒掉。
    for (const pack of input.packs ?? []) await this.loadPack(pack)
    this.commitProjection(this.projectPackContributions())
    this.projectionFailure = null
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
   * Loader 的 `load()` 在既有注册表之上追加，因此这里只发现并装载这一个 pack，
   * 已激活的 mod 不会被重复注册。返回是否真的进了激活表——没进（拒载 / 不含 Agent 轴）
   * 由调用方回落「重启后生效」提示。
   */
  public async activatePack(pack: AgentModPackDescriptorLike): Promise<boolean> {
    if (this.projectionFailure)
      throw userFacingError('MOD_PROJECTION_RECOVERY_REQUIRED', this.projectionFailure, {
        key: 'errors.mod.projectionUnavailable',
      })
    return this.loadPack(pack)
  }

  private async loadPack(pack: AgentModPackDescriptorLike): Promise<boolean> {
    const discovery = await discoverAgentModPackages({
      packs: [pack],
      reader: this.reader,
    })
    this.hostRejections.delete(pack.id)
    if (!isEmpty(discovery.diagnostics))
      this.hostDiscoveries.set(pack.id, { pack, diagnostics: discovery.diagnostics })
    else this.hostDiscoveries.delete(pack.id)
    this.assembled = true
    if (isEmpty(discovery.packages)) return false
    const previousIds = new Set(this.loader.getReport().activated.map((state) => state.modId))
    // IO 完成后，Loader 注册、宿主预检/提交与失败撤销之间没有 await；候选 hooks 不跨异步边界泄出。
    this.loader.load(discovery.packages)
    const added = this.loader.getReport().activated.filter((state) => !previousIds.has(state.modId))
    try {
      this.commitProjection(this.projectPackContributions())
    } catch (error) {
      if (isEmpty(added)) throw error
      for (const state of added) {
        this.loader.deactivate(state.modId)
        this.hostRejections.set(state.modId, {
          ...state,
          status: 'rejected',
          activeAxes: [],
          absentAxes: [],
          unroutedAxes: [],
          contributionCount: 0,
          contributionsByAxis: {},
          reasons: [
            `宿主落地失败，已撤销该 Mod 的全部贡献；请修正声明或绑定后重新启用：${AppError.getMessage(error)}`,
          ],
        })
      }
      if (AppError.from(error).code === 'MOD_PROJECTION_ROLLBACK_FAILED') throw error
      return false
    }
    for (const state of added) this.hostRejections.delete(state.modId)
    return this.loader.getReport().activated.some((state) => state.origin === pack.specifier)
  }

  /** 停用一个 mod：贡献摘除，持久化数据按孤儿保全语义保留。 */
  public deactivate(modId: string): boolean {
    if (this.projectionFailure)
      throw userFacingError('MOD_PROJECTION_RECOVERY_REQUIRED', this.projectionFailure, {
        key: 'errors.mod.projectionUnavailable',
      })
    if (!this.isModActive(modId)) {
      const discoveryRemoved = this.hostDiscoveries.delete(modId)
      return this.hostRejections.delete(modId) || discoveryRemoved
    }
    const next = partitionSnapshotByOwner(
      this.loader.snapshot(),
      (owner) => owner !== BuiltinAgentModId && owner !== modId
    )
    // 先验证并落地移除后的完整投影；提交失败时 Loader 与旧投影一同保留。
    this.commitProjection(projectAgentModSnapshot(next))
    const removed = this.loader.deactivate(modId)
    this.hostRejections.delete(modId)
    this.hostDiscoveries.delete(modId)
    return removed
  }

  public getOverview(): DesktopAgentModOverview {
    const report = this.loader.getReport()
    const mods: DesktopAgentModPackSummary[] = report.activated.map((state) => ({
      modId: state.modId,
      version: state.version,
      // 装载态现在带 manifest 的展示名；缺省仍回落 id（此前恒等于 id，注册表只能显示裸 id）。
      displayName: state.displayName || state.modId,
      description: state.description,
      publisher: state.publisher,
      origin: state.origin,
      source: state.source,
      trust: state.trust,
      permissions: state.permissions,
      status: state.status,
      activeAxes: state.activeAxes,
      absentAxes: state.absentAxes,
      unroutedAxes: state.absentAxes.filter((axis) => DesktopAgentModUnroutedAxisSet.has(axis)),
      contributionCount: state.contributionCount,
      contributionsByAxis: state.contributionsByAxis,
      reasons: [],
    }))
    if (this.projectionFailure) {
      for (const mod of mods) {
        if (mod.modId === BuiltinAgentModId) continue
        mod.status = 'rejected'
        mod.activeAxes = []
        mod.contributionCount = 0
        mod.contributionsByAxis = {}
        mod.reasons = [this.projectionFailure]
      }
    }
    const latestRejections = new Map(
      report.rejected.map((rejection) => [rejection.modId ?? rejection.origin, rejection])
    )
    for (const rejection of latestRejections.values()) {
      if (this.hostDiscoveries.has(rejection.modId ?? rejection.origin)) continue
      if (mods.some((mod) => mod.modId === (rejection.modId ?? rejection.origin))) continue
      mods.push({
        modId: rejection.modId ?? rejection.origin,
        version: '',
        // 拒载的 mod 没走完解析，manifest 元数据一律取不到——只能回 id，不编造。
        displayName: rejection.modId ?? rejection.origin,
        description: '',
        publisher: '',
        origin: rejection.origin,
        source: 'pack',
        trust: '',
        permissions: [],
        status: 'rejected',
        activeAxes: [],
        absentAxes: [],
        unroutedAxes: [],
        contributionCount: 0,
        contributionsByAxis: {},
        reasons: rejection.diagnostics.map((diagnostic) => diagnostic.message),
      })
    }
    for (const rejection of this.hostRejections.values()) {
      const index = mods.findIndex((mod) => mod.modId === rejection.modId)
      if (index >= 0) mods.splice(index, 1)
      mods.push(rejection)
    }
    for (const { pack, diagnostics } of this.hostDiscoveries.values()) {
      if (report.activated.some((state) => state.modId === pack.id)) continue
      const reasons = diagnostics
        .filter(
          (diagnostic) =>
            diagnostic.code !== 'mod.pack-disabled' &&
            diagnostic.code !== 'mod.pack-agent-section-absent'
        )
        .map((diagnostic) => diagnostic.message)
      // 没有 Agent 节和用户停用只是 owner 的跳过事实；读取/信封/绑定错误才是拒载。
      if (isEmpty(reasons)) continue
      const index = mods.findIndex((mod) => mod.modId === pack.id)
      if (index >= 0) mods.splice(index, 1)
      mods.push({
        modId: pack.id,
        version: pack.version,
        displayName: pack.id,
        description: '',
        publisher: '',
        origin: pack.specifier,
        source: 'pack',
        trust: '',
        permissions: [],
        status: 'rejected',
        activeAxes: [],
        absentAxes: [],
        unroutedAxes: [],
        contributionCount: 0,
        contributionsByAxis: {},
        reasons,
      })
    }

    return {
      generation: report.generation,
      assembled: this.assembled,
      degradedReason: this.projectionFailure ?? this.degradedReason,
      mods,
      diagnostics: [
        ...report.diagnostics,
        ...this.hostDiagnostics,
        ...[...this.hostDiscoveries.values()].flatMap((discovery) => discovery.diagnostics),
        ...this.getUnroutedAxisDiagnostics(),
        ...(this.projectionFailure
          ? [{ code: 'desktop.mod.projection-unavailable', message: this.projectionFailure }]
          : []),
        ...[...this.hostRejections.values()].map((mod) => ({
          code: 'desktop.mod.activation-failed',
          modId: mod.modId,
          origin: mod.origin,
          message: mod.reasons.join('\n'),
        })),
      ],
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

  /** 当前 generation 的完整 Agent Surface；调用方不得拆轴读 Loader。 */
  public getSurfaceSnapshot(): AgentModSurfaceSnapshot {
    const snapshot = this.loader.snapshot()
    return createAgentModSurfaceSnapshot(
      this.projectionFailure
        ? partitionSnapshotByOwner(snapshot, (modId) => modId === BuiltinAgentModId)
        : snapshot
    )
  }

  private commitProjection(projection: DesktopAgentModProjection): void {
    this.sinks.prepare?.(projection)
    let diagnostics: AgentModDiagnostic[]
    try {
      diagnostics = this.writeProjection(projection)
    } catch (error) {
      // sink 是完整快照替换；意外提交失败时回放上一份完整投影，不能保留新旧轴混装。
      try {
        this.writeProjection(this.committedProjection)
      } catch (rollbackError) {
        this.projectionFailure = `Mod 投影提交和恢复均失败，宿主注册表需要重新装配：${AppError.getMessage(rollbackError)}`
        throw userFacingError(
          'MOD_PROJECTION_ROLLBACK_FAILED',
          this.projectionFailure,
          { key: 'errors.mod.projectionUnavailable' },
          { context: { commitError: AppError.getMessage(error) } }
        )
      }
      throw error
    }
    this.committedProjection = projection
    this.hostDiagnostics.length = 0
    this.hostDiagnostics.push(...diagnostics)
  }

  private writeProjection(projection: DesktopAgentModProjection): AgentModDiagnostic[] {
    const diagnostics: AgentModDiagnostic[] = []
    this.applyAxis('spaces', () => this.sinks.surface?.(projection.surface))
    this.applyAxis('tools', () => {
      // 落点回的诊断并入 overview：轴接住了不等于每条贡献都落了地，差额必须可见。
      diagnostics.push(...(this.sinks.tools?.(projection.tools, projection.surface) ?? []))
    })
    this.applyAxis('promptSegments', () =>
      this.sinks.promptSegments?.(projection.surface.promptSegments)
    )
    this.applyAxis('skills', () => {
      // 落点回的诊断并入 overview：轴接住了不等于每条贡献都落了地，差额必须可见。
      diagnostics.push(...(this.sinks.skills?.(projection.skills, this.landingContext) ?? []))
    })
    this.applyAxis('subAgentTypes', () => {
      diagnostics.push(...(this.sinks.subAgentTypes?.(projection.subAgentTypes) ?? []))
    })
    return diagnostics
  }

  /**
   * 按 mod 记「未接线轴」诊断。
   *
   * 只挑 {@link DesktopAgentModUnroutedAxes} 那一档：`absentAxes` 里其余成因（将来可能有的
   * 按信任级/按壳裁剪）不该借用这句话。诊断随当前激活表现算，因此停用一个 mod 后它的那几条
   * 当场消失，不会在注册表页留残影。
   */
  private getUnroutedAxisDiagnostics(): AgentModDiagnostic[] {
    const diagnostics: AgentModDiagnostic[] = []
    for (const state of this.loader.getReport().activated) {
      for (const axis of state.absentAxes) {
        if (!DesktopAgentModUnroutedAxisSet.has(axis)) continue
        diagnostics.push({
          code: 'desktop.mod.axis-unrouted',
          message: `mod「${state.modId}」贡献了 ${axis} 轴，但 Desktop 还没有把这条轴接进任何运行时消费者：本轴的贡献已被裁剪，今天不会生效。`,
          path: `contributes.${axis}`,
          modId: state.modId,
          origin: state.origin,
        })
      }
    }
    return diagnostics
  }

  private applyAxis(axis: AgentModContributionAxisName, apply: () => void): void {
    try {
      apply()
    } catch (error) {
      throw userFacingError(
        'MOD_AXIS_LANDING_FAILED',
        `${axis} 轴投影落地失败：${AppError.getMessage(error)}`,
        { key: 'errors.mod.projectionUnavailable' },
        { context: { axis } }
      )
    }
  }
}

export { DesktopAgentModRuntime }
export type {
  DesktopAgentModLandingContext,
  DesktopAgentModOverview,
  DesktopAgentModPackSummary,
  DesktopAgentModSettingsPort,
}
