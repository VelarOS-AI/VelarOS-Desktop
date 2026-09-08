import { Log } from '@velaros-ai/core'

import type {
  ModSettingsDeclaration,
  ModShellContributionDeclaration,
  SystemInstallScannedModArchiveRequest,
  SystemModArchiveScanReport,
} from '@velaros/ipc'

import { userFacingError } from '@shared/errors/UserFacingError'

import type {
  DesktopAgentModPackRecord,
  DesktopAgentModPackStore,
  DesktopAgentModUninstallResult,
} from '../storage/kernel/AgentModPackStore'
import { VelarModArchiveImporter } from '../storage/kernel/VelarModArchive'

import type {
  DesktopAgentModOverview,
  DesktopAgentModPackSummary,
  DesktopAgentModRuntime,
} from './AgentModRuntime'
import { type ModShellAssetReader, resolveModShellContributionAssets } from './ModShellAssets'
import { parseModShellContributions } from './ModShellContributions'
import { parseModUiSettings } from './ModUiSettings'
import type { ModCapabilityOriginLease } from './ModCapabilityBroker'

type DesktopModPack = DesktopAgentModPackRecord

/**
 * mod 门面看到的授权账本切面。
 *
 * 运行期临时授权只发生在 Ring 0 broker；唯一例外是 `.velarmod` 导入事务的
 * `replaceGrantsForMod`：它只能消费主进程复扫票据确认过的 manifest 权限子集，并把用户在
 * 导入对话框里的勾选作为该版本完整授权集落盘，不是通用 grant IPC。
 */
interface ModServicePermissionGrantPort {
  listGrantsForMod(modId: string): readonly string[]
  revoke(modId: string, permission: string): Promise<boolean>
  replaceGrantsForMod(modId: string, permissions: readonly string[]): Promise<void>
}

/** 一个 pack 在设置页的四态：加载 / 部分加载 / 拒载 / 未装载（含被停用）。 */
type DesktopModStatus = 'active' | 'partial' | 'rejected' | 'inactive'

interface DesktopModPackView {
  id: string
  kind: DesktopModPack['kind']
  /** 设置页「来自 <mod>」来源标注取此值；缺省回落 id。 */
  displayName: string
  /** 壳派生的露面档（见 IPC 的 SystemModVisibility）——mod 不能自报。 */
  visibility: 'internal' | 'user'
  /** manifest 的一句话说明与发布者；缺省空串（注册表按空值收起该行）。 */
  description: string
  publisher: string
  version: string
  enabled: boolean
  provides: readonly string[]
  specifier: string
  /** 领域 Loader 判定的信任级；未激活为空串（T3 原生档的放行判据）。 */
  trust: string
  status: DesktopModStatus
  /** 已落地的贡献轴。 */
  activeAxes: readonly string[]
  /** 宿主无落点被裁剪的轴（partial 的原因）。 */
  absentAxes: readonly string[]
  /** 缺席轴里「Desktop 尚未接线」的那一档；设置页显示为「未接线轴」。 */
  unroutedAxes: readonly string[]
  contributionCount: number
  /** 逐轴贡献条目数（只含真落地的轴）。 */
  contributionsByAxis: Readonly<Record<string, number>>
  /** 拒载 / 跳过原因（可读诊断正文）。 */
  reasons: readonly string[]
  /**
   * 该 mod 声明的设置分区（壳解析 `ui.settings` 的结果）。
   *
   * **装了才出现**（蓝图 §3.5 修订第 2 条）：只有激活态（active / partial）才带声明；
   * 停用 / 拒载即为 null，设置区随之从注册表消失。**落盘值一律不动**——「看不见」与
   * 「被删掉」是两件事（§3.7 orphaned-but-preserved）。
   */
  settings: Nullable<ModSettingsDeclaration>
  /**
   * 该 mod 声明的壳 UI 贡献（壳解析 `ui.dock` / `ui.actions` / `ui.sidePanels` / `ui.toolCards`
   * 的结果，T2 渲染档的入口文件已在此前读成 HTML）。
   *
   * 与 {@link DesktopModPackView.settings} 同一条「装了才出现」语义：只有激活态（active /
   * partial）才带声明；停用 / 拒载即为 null，三轴注册项与工具卡随之从界面消失。
   */
  shellContributions: Nullable<ModShellContributionDeclaration>
  /**
   * 已获用户授权的 Ring 0 权限位。
   *
   * 与 `settings` / `shellContributions` 的「装了才出现」**刻意不同**：停用 / 拒载的 mod 也照列。
   * 授权是安全事实，用户必须能看见「这个我停掉的 mod 手上还攥着 fs:write」并当场撤销。
   */
  grantedPermissions: readonly string[]
  /** 当前 pack 版本声明的 Ring 0 权限位。 */
  declaredPermissions: readonly string[]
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

/**
 * 露面档的**唯一派生点**。
 *
 * 判据只有一条：随包件（`kind==='system'`）里，**壳显式标了可选位的**露面，其余是基础设施。
 * 可选位由随包注册侧显式给（`optionalBundledModIds`），
 * mod 仍不能自报——否则恶意 mod 自称基础设施就能把自己藏进注册表看不见的地方。
 */
function deriveModVisibility(
  kind: DesktopModPack['kind'],
  optional: boolean
): DesktopModPackView['visibility'] {
  return kind === 'system' && !optional ? 'internal' : 'user'
}

function toBundledView(summary: DesktopAgentModPackSummary): DesktopModPackView {
  return {
    id: summary.modId,
    kind: 'system',
    // 不经 pack 注册表的随包内置轴 mod：恒加载、无启停通道，定义上就是基础设施。
    visibility: 'internal',
    displayName: summary.displayName,
    description: summary.description,
    publisher: summary.publisher,
    version: summary.version,
    enabled: true,
    provides: [],
    specifier: summary.origin,
    trust: summary.trust,
    status: summary.status === 'rejected' ? 'rejected' : summary.status,
    activeAxes: summary.activeAxes,
    absentAxes: summary.absentAxes,
    unroutedAxes: summary.unroutedAxes,
    contributionCount: summary.contributionCount,
    contributionsByAxis: summary.contributionsByAxis,
    reasons: summary.reasons,
    // 随包内置轴 mod 的贡献 Desktop 早已直连消费，不经声明式设置 / 壳 UI DSL。
    settings: null,
    shellContributions: null,
    grantedPermissions: [],
    declaredPermissions: summary.permissions,
  }
}

async function toPackView(
  pack: DesktopModPack,
  summary: LooseOptional<DesktopAgentModPackSummary>,
  readAsset: ModShellAssetReader,
  /** 领域 Loader 与落点回的、点名了本 mod 的诊断（缺绑定 / 档位降级 / 重名被盖住…）。 */
  modDiagnostics: readonly string[],
  grantedPermissions: readonly string[]
): Promise<DesktopModPackView> {
  const base = {
    id: pack.id,
    kind: pack.kind,
    visibility: deriveModVisibility(pack.kind, pack.optional),
    displayName: pack.displayName,
    // pack 记录来自磁盘 manifest；激活态的 summary 也带同样的字段，两者一致时取前者即可。
    description: pack.description || summary?.description || '',
    publisher: pack.publisher || summary?.publisher || '',
    version: pack.version,
    enabled: pack.enabled,
    provides: pack.provides,
    specifier: pack.specifier,
    trust: summary?.trust ?? '',
    grantedPermissions,
    declaredPermissions: pack.permissions,
  }
  if (!summary)
    return {
      ...base,
      status: 'inactive',
      activeAxes: [],
      absentAxes: [],
      unroutedAxes: [],
      contributionCount: 0,
      contributionsByAxis: {},
      reasons: [],
      // 停用 / 未装载：设置区与壳 UI 贡献都不渲染，但 `mods.<modId>.*` 的落盘值原样留着。
      settings: null,
      shellContributions: null,
    }
  const status = summary.status === 'rejected' ? 'rejected' : summary.status
  // `ui` 节由壳独家解释（loader 把它当不透明信封放行）；解析诊断并入 reasons，
  // 在 mod 注册表页可见——坏声明必须能被 mod 作者看见，不许静默吞。
  const active = status === 'active' || status === 'partial'
  const parsed = active
    ? parseModUiSettings(pack.ui)
    : { declaration: null, diagnostics: [] as readonly string[] }
  // 信任级从**激活态描述符**取（领域 Loader 判定的那一份），壳不自己发明信任级：
  // T3 原生档与 code-handler 的放行与否在解析期就定，越权载荷因此根本不会被读出来。
  const parsedShell = active
    ? parseModShellContributions(pack.ui, { trust: summary.trust })
    : { declaration: null, diagnostics: [] as readonly string[] }
  // T2 的 `entry` 在这一步才读盘（有界 + 越界拒载）：解析器保持纯函数，IO 只在门面这一层发生。
  const resolvedShell = await resolveModShellContributionAssets(parsedShell.declaration, {
    packDirectory: pack.specifier,
    readAsset,
  })
  return {
    ...base,
    status,
    activeAxes: summary.activeAxes,
    absentAxes: summary.absentAxes,
    unroutedAxes: summary.unroutedAxes,
    contributionCount: summary.contributionCount,
    contributionsByAxis: summary.contributionsByAxis,
    reasons: [
      ...new Set([
        ...summary.reasons,
        // 装载成功 ≠ 每条贡献都落了地：轴级诊断与拒载原因同列，mod 作者不必猜。
        ...modDiagnostics,
        ...parsed.diagnostics,
        ...parsedShell.diagnostics,
        ...resolvedShell.diagnostics,
      ]),
    ],
    settings: parsed.declaration,
    shellContributions: resolvedShell.declaration,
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
  private readonly archiveImporter = new VelarModArchiveImporter()
  private mutationTail: Promise<unknown> = Promise.resolve()
  private readonly lifecycleStates = new Map<
    string,
    { controller: AbortController; pending: boolean }
  >()

  private beginLifecycleChange(modId: string) {
    this.lifecycleStates.get(modId)?.controller.abort()
    const state = { controller: new AbortController(), pending: true }
    this.lifecycleStates.set(modId, state)
    return state
  }

  private finishLifecycleChange(
    modId: string,
    state: { controller: AbortController; pending: boolean }
  ): void {
    if (this.lifecycleStates.get(modId) === state) state.pending = false
  }

  public acquireCapabilityLease(modId: string): Nullable<ModCapabilityOriginLease> {
    if (!this.isModActive(modId)) return null
    let state = this.lifecycleStates.get(modId)
    if (!state) {
      state = { controller: new AbortController(), pending: false }
      this.lifecycleStates.set(modId, state)
    }
    const signal = state.controller.signal
    return Object.freeze({ signal, isCurrent: () => !signal.aborted && this.isModActive(modId) })
  }

  /** 持久位、贡献投影和领域生命周期共享提交顺序，后来的停用不能被迟到装载覆盖。 */
  private mutate<T>(action: () => Promise<T>): Promise<T> {
    const result = this.mutationTail.then(action, action)
    this.mutationTail = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }

  public constructor(
    private readonly packStore: DesktopAgentModPackStore,
    private readonly agentModRuntime: DesktopAgentModRuntime,
    /** Ring 0 授权账本；导入确认是安装事务的一部分，运行期临时授权仍只走 broker。 */
    private readonly permissionGrants: ModServicePermissionGrantPort,
    private readonly lifecycle: {
      /** 增量启用成功后的运行态接线；拒载时不调用。 */
      onActivated?: (modId: string) => void | Promise<void>
      onDisabled?: (modId: string) => void | Promise<void>
      /**
       * 卸载完成后的收尾（与 `onDisabled` **不同**：停用是可逆的，授权集该留着；
       * 卸载是「这个 mod 走了」，装回来是一个全新的信任决定，授权必须清）。
       */
      onUninstalled?: (modId: string) => void | Promise<void>
    } = {}
  ) {}

  /**
   * 某个 mod 此刻是否真的在供货（active / partial 都算开）。
   *
   * 读的是**装载报告**而不是 pack 的 `enabled` 持久位：启用位说的是"用户想开"，装载报告
   * 说的是"贡献到底接上了没有"。拒载 / 需重启的 pack 两者会分叉，而调用方（空间运行期门）
   * 要断言的永远是后者。
   */
  public isModActive(modId: string): boolean {
    return !this.lifecycleStates.get(modId)?.pending && this.agentModRuntime.isModActive(modId)
  }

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
    const diagnosticsByMod = new Map<string, string[]>()
    for (const diagnostic of agent.diagnostics) {
      if (!diagnostic.modId) continue
      diagnosticsByMod.set(diagnostic.modId, [
        ...(diagnosticsByMod.get(diagnostic.modId) ?? []),
        diagnostic.message,
      ])
    }
    const packViews = await Promise.all(
      packs.map((pack) =>
        // 文件访问只从 storage 层出口（架构守卫机械拦截 kernel 层直连 node:fs）。
        toPackView(
          pack,
          summaries.get(pack.id),
          // pack 目录一并交给 storage 层：真实路径的包含校验（挡符号链接逃逸）在那一层做。
          (path) => this.packStore.readPackAsset(pack.specifier, path),
          diagnosticsByMod.get(pack.id) ?? [],
          this.permissionGrants.listGrantsForMod(pack.id)
        )
      )
    )
    return {
      registryAvailable: error === null,
      degradedReason: error ?? agent.degradedReason,
      // 隔离项(签名复验失败)以 rejected 视图并入，不静默消失。
      packs: [...packViews, ...this.toQuarantineViews()],
      bundled: agent.mods
        .filter((summary) => !packIds.has(summary.modId))
        .map((summary) => toBundledView(summary)),
      generation: agent.generation,
    }
  }

  /**
   * marketplace-signed 复验失败被隔离的 pack —— 不静默丢弃，作为 rejected 视图并进设置页。
   *
   * 隔离记账在 {@link DesktopAgentModPackStore.list} 期填充，故此处读到的是最近一次 list 的结果。
   */
  private toQuarantineViews(): readonly DesktopModPackView[] {
    return [...this.packStore.listQuarantine().entries()].map(([id, reason]) => ({
      id,
      kind: 'user' as const,
      // 隔离项是用户装进来的东西出了问题，必须看得见。
      visibility: 'user' as const,
      // 隔离项没走完解析，manifest 元数据一律取不到——回 id、留空，不编造。
      displayName: id,
      description: '',
      publisher: '',
      version: '',
      enabled: false,
      provides: [],
      specifier: '',
      trust: 'marketplace-signed',
      status: 'rejected' as const,
      activeAxes: [],
      absentAxes: [],
      unroutedAxes: [],
      contributionCount: 0,
      contributionsByAxis: {},
      reasons: [reason],
      settings: null,
      shellContributions: null,
      // 隔离项从没激活过，也就从没有过授权面；空表不是"未知"，是"确实一位都没有"。
      grantedPermissions: [],
      declaredPermissions: [],
    }))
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
    const lifecycleState = this.beginLifecycleChange(id)
    return this.mutate(async () => {
      const ok = await this.packStore.setEnabled(id, enabled)
      if (!enabled) {
        this.agentModRuntime.deactivate(id)
        await this.lifecycle.onDisabled?.(id)
        return { ok, reloadRequired: false }
      }
      const { packs } = await this.listPacks()
      const pack = packs.find((candidate) => candidate.id === id)
      if (!pack) return { ok, reloadRequired: true }
      const activated = await this.agentModRuntime.activatePack(pack)
      this.finishLifecycleChange(id, lifecycleState)
      if (activated) await this.lifecycle.onActivated?.(id)
      return { ok, reloadRequired: !activated }
    })
  }

  /** 外部导入第一阶段：只读扫描并签发绑定文件摘要的短期确认票据。 */
  public scanArchive(path: string): Promise<SystemModArchiveScanReport> {
    return this.archiveImporter.scan(path)
  }

  /**
   * 外部导入第二阶段：复扫同一实物 → 安装 → 用勾选结果替换授权集 → 按用户选择激活。
   * renderer 传来的权限数组只能是扫描声明的子集，校验由 importer 在主进程执行。
   */
  public async installScannedArchive(
    request: SystemInstallScannedModArchiveRequest
  ): Promise<{ pack: DesktopModPack; reloadRequired: boolean }> {
    return this.mutate(async () => {
      const prepared = await this.archiveImporter.prepareInstall(request)
      const lifecycleState = this.beginLifecycleChange(prepared.report.mod.id)
      try {
        const pack = await this.packStore.installStagedPack(prepared.stagingDirectory)
        if (pack.id !== prepared.report.mod.id) {
          throw userFacingError('SECURITY', '安装阶段的 Mod 身份与扫描结果不一致。', {
            key: 'errors.mod.installIdentityMismatch',
          })
        }

        // 更新同 id 包时，取消勾选意味着明确收回上一版权限，不保留历史扩大面。
        await this.permissionGrants.replaceGrantsForMod(pack.id, prepared.grantedPermissions)
        if (request.enable === false) {
          await this.packStore.setEnabled(pack.id, false)
          this.agentModRuntime.deactivate(pack.id)
          await this.lifecycle.onDisabled?.(pack.id)
          return { pack: { ...pack, enabled: false }, reloadRequired: false }
        }
        const activated = await this.agentModRuntime.activatePack(pack)
        this.finishLifecycleChange(pack.id, lifecycleState)
        if (activated) await this.lifecycle.onActivated?.(pack.id)
        return { pack, reloadRequired: !activated }
      } finally {
        await prepared.cleanup()
      }
    })
  }

  /**
   * managed 安装：把已下载/解压好的暂存目录版本化落盘（签名门 + 回滚窗口在 store）。
   * 装完即增量装进同一个 Loader（免重启）。
   */
  public async installStagedPack(
    stagingDirectory: string
  ): Promise<{ pack: DesktopModPack; reloadRequired: boolean }> {
    return this.mutate(async () => {
      const pack = await this.packStore.installStagedPack(stagingDirectory)
      const lifecycleState = this.beginLifecycleChange(pack.id)
      if (!pack.enabled) return { pack, reloadRequired: false }
      const activated = await this.agentModRuntime.activatePack(pack)
      this.finishLifecycleChange(pack.id, lifecycleState)
      if (activated) await this.lifecycle.onActivated?.(pack.id)
      return { pack, reloadRequired: !activated }
    })
  }

  /** 回滚到前一版本：先摘除当前激活（换目录换 specifier），再增量装回退目录。 */
  public async rollback(id: string): Promise<{ pack: DesktopModPack; reloadRequired: boolean }> {
    const lifecycleState = this.beginLifecycleChange(id)
    return this.mutate(async () => {
      const pack = await this.packStore.rollback(id)
      this.agentModRuntime.deactivate(id)
      if (!pack.enabled) return { pack, reloadRequired: false }
      const activated = await this.agentModRuntime.activatePack(pack)
      this.finishLifecycleChange(id, lifecycleState)
      if (activated) await this.lifecycle.onActivated?.(pack.id)
      return { pack, reloadRequired: !activated }
    })
  }

  /**
   * 两段式卸载（蓝图 §3.7）：先停用（摘除贡献，数据孤儿保全），再解除登记；
   * `clearData` 显式为真时才删盘上产物，默认保留（永不静默硬删）。
   */
  public async uninstall(
    id: string,
    options: { clearData?: boolean } = {}
  ): Promise<DesktopAgentModUninstallResult> {
    this.beginLifecycleChange(id)
    return this.mutate(async () => {
      await this.packStore.setEnabled(id, false)
      this.agentModRuntime.deactivate(id)
      await this.lifecycle.onDisabled?.(id)
      const result = await this.packStore.uninstall(id, options)
      // 授权集随卸载一起清：留着等于「装回来即自动拥有上次的全部权限」，
      // 那是一次用户从没做过的授权决定（`clearData` 管的是 mod 自己的数据，不是宿主的安全判定）。
      await this.lifecycle.onUninstalled?.(id)
      return result
    })
  }

  /**
   * 壳能力总线的发起方回查（{@link ModCapabilityBrokerPorts.resolveOrigin} 的实现）。
   *
   * 只认**领域 Loader 的激活报告**：停用 / 卸载后 mod 就从报告里消失，残留界面派发的意图
   * 因此当场失去调用资格。同步查（进程内报告），不读盘——权限判定路径上不该有 IO 抖动。
   */
  public resolveShellCapabilityOrigin(
    modId: string
  ): Nullable<{ active: boolean; trust: string; declaredPermissions: readonly string[] }> {
    const summary = this.agentModRuntime
      .getOverview()
      .mods.find((candidate) => candidate.modId === modId)
    if (!summary) return null

    return {
      active: this.isModActive(modId),
      trust: summary.trust,
      declaredPermissions: summary.permissions,
    }
  }

  /**
   * 撤销一位已授权的 Ring 0 权限。
   *
   * 幂等：本来就没授权时回 `revoked:false`，不报错——撤销一个不存在的授权与撤销成功，
   * 对用户来说终态相同（这一位现在是 denied）。
   */
  public async revokeModPermission(
    modId: string,
    permission: string
  ): Promise<{ revoked: boolean; remaining: readonly string[] }> {
    const revoked = await this.permissionGrants.revoke(modId, permission)
    return { revoked, remaining: this.permissionGrants.listGrantsForMod(modId) }
  }

  /** 启动后的一次性装载：本地 pack 清单 → Agent 领域 Loader。 */
  /** Host 启动时唯一的 Mod 装载入口；内部再按 section 路由给各领域 owner。 */
  public async assemble(): Promise<DesktopAgentModOverview> {
    const states = [...this.lifecycleStates.keys()].map(
      (id) => [id, this.beginLifecycleChange(id)] as const
    )
    return this.mutate(async () => {
      const { packs, error } = await this.listPacks()
      if (error !== null) return this.agentModRuntime.assembleDegraded(error)
      const overview = await this.agentModRuntime.assemble({ packs })
      for (const [id, state] of states) this.finishLifecycleChange(id, state)
      return overview
    })
  }
}

export { DesktopModService }
