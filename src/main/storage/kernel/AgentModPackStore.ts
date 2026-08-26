import { cp, mkdir, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

import type {
  AgentModBindings,
  AgentModPackDescriptorLike,
  AgentModPackReader,
} from '@velaros-ai/agent'
import { BuiltinAgentModId } from '@velaros-ai/agent'
import { isArray, isPlainObject, isString, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { writeJsonFileAtomically } from '@velaros-ai/core/utils/FilePersistence'
import {
  parseVelarosModEnvelope,
  VelarosModManifestFileName,
} from '@velaros-ai/kernel/contracts/protocol'

import { userFacingError } from '@shared/errors/UserFacingError'

import type { ExternalModCommandPermissionPort } from '../../kernel/ExternalModCommandRuntime'
import {
  loadExternalModHookBindings,
} from '../../kernel/ExternalModHookBindings'
import { loadExternalModToolBindings } from '../../kernel/ExternalModToolBindings'
import { storagePathService } from '../core/PathService'

import { loadModPackTextBindings } from './ModPackTextAssets'
import {
  computeModArtifactDigest,
  type ModArtifactEntry,
  ModSignatureFileName,
  parseModSignatureFile,
  verifyModSignature,
} from './ModSignature'

/**
 * 本地 mod pack 存储 —— 蓝图 §8.4 收敛表第三行的**唯一 mod 安装器**。
 *
 * kernel-contract §15.1 原则三：pack 的发现 / 启停 / 安装 / 卸载 / 回滚**单一 owner**。
 * 三种来源合成一份清单：
 *  1. **managed 安装**（版本化寻址）：`storage/mods/<id>/<version>/`，活跃版本住注册表；
 *     支持回滚（保留前一版本目录）与两段式卸载。marketplace-signed 走签名门。
 *  2. **legacy 平铺目录**：`storage/mods/<id>/velaros.mod.json`（registry v1 遗留 / 手放），照读。
 *  3. **external 登记目录**：注册表登记的外部 pack 目录（原地 local-dev，不复制、不回滚）。
 *
 * 蓝图 §3.4 v4 三补齐随本刀落地：**版本化寻址（去 latest-only）+ Ed25519 签名验签 + 回滚**。
 * 签名是安全门：marketplace-signed 产物验签失败即拒装 / 隔离，给可读诊断，绝不静默降级。
 */

// ─── 信任级宿主盖章（安全边界） ───────────────────────────────────────────────────

/**
 * 宿主盖章后的**磁盘**信任级：只有两档。
 *
 * `bundled-official` 的语义是「随包出厂」——一个只有宿主知道的事实，manifest 在定义上无权断言它。
 * 而它恰恰是最高档：T3 原生模块（Blob URL 动态 import 任意 ES 模块进渲染进程）与 code-handler
 * 命令都认这一档。放任自报的后果是信任梯子只焊了中间一级：marketplace-signed（弱一档）要验
 * Ed25519，bundled-official（强一档）什么都不验——任何人给一个目录塞一行
 * `"trust":"bundled-official"`，用户点一次「从目录安装」就拿到渲染进程任意代码执行，
 * 且设置页连「未签名来源」的徽章都不会亮（自报即被当成已背书）。
 *
 * 因此：**从磁盘/市场读进来的 pack 一律只有「验签通过 = marketplace-signed」和「其余 = local-dev」两档**。
 */
type DesktopDiskModTrust = 'marketplace-signed' | 'local-dev'

/** 宿主盖章：签名是唯一背书，没有签名就是 local-dev。见 {@link DesktopDiskModTrust}。 */
function stampDiskModTrust(signatureVerified: boolean): DesktopDiskModTrust {
  return signatureVerified ? 'marketplace-signed' : 'local-dev'
}

/**
 * 自报信任级高于宿主盖章的那一档 —— 记诊断用。
 *
 * 只降级不拒载（形态宽容）：pack 本身可能完全正常，只是信任级写错/写高了；
 * 但这件事必须留痕，不能静默改掉一个安全相关的字段。
 */
function isModTrustSelfClaimAboveStamp(claimed: unknown, stamped: string): boolean {
  return isString(claimed) && claimed !== stamped && claimed !== 'local-dev'
}

/**
 * 把宿主盖的章写回**整份信封**的 agent 节。
 *
 * 必须落到这里而不是只落到 store 的记录上：领域 Loader 的信任级取自它自己经
 * {@link AgentModPackReader.readManifest} 读到的 manifest（`AgentModLoader` 读 `manifest.trust`），
 * 而 T3 门与 code-handler 门用的正是 Loader 那一份。只改 store 记录 = 只改了徽章，门照旧开着。
 */
function stampDiskManifestTrust(raw: unknown, trust: DesktopDiskModTrust): unknown {
  if (!isPlainObject(raw) || !isPlainObject(raw.agent)) return raw
  return { ...raw, agent: { ...raw.agent, trust } }
}

// ─── safe path segment（id/version 来自 manifest，落盘前必须挡住路径穿越） ─────────
const SafePathSegmentPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u
function assertSafeSegment(value: string, what: string): string {
  if (!SafePathSegmentPattern.test(value) || value.includes('..')) {
    throw new AppError('VALIDATION', `${what}「${value}」含非法字符，不能作为落盘路径段`)
  }
  return value
}

interface DesktopAgentModPackRecord extends AgentModPackDescriptorLike {
  readonly id: string
  readonly kind: 'system' | 'user' | 'contrib'
  readonly version: string
  /** `module.displayName`，缺省回落 id；设置页的来源标注取此值。 */
  readonly displayName: string
  /**
   * 展示元数据：一句话说明与发布者，缺省为空串。
   *
   * 与 displayName 同住 agent 节、同一条搬运路径。此前只有 displayName 过了这条链，
   * 于是 Mod 注册表只能拿版本和轴账目拼一条 `·` 长串当描述——不是没显示，是拿不到。
   */
  readonly description: string
  readonly publisher: string
  readonly enabled: boolean
  /** 本 pack **出厂**是否默认启用（不是当前启停态）。 */
  readonly defaultEnabled: boolean
  /**
   * 这个随包官方件是不是**用户可选能力**——壳持有的显式位，**mod 不能自报**。
   *
   * 旧规则拿 `defaultEnabled` 反推（随包且默认开 = 基础设施 → 藏起来）。那条推断在
   * 「默认开、但用户有权关」这一档上必然出错：浏览器工作区 mod 默认必须是开的，
   * 按旧规则就被判成基础设施而彻底藏掉，用户永远关不掉它。默认态与可选性是两件事，
   * 从此各占一位（§14 实现修正）。
   *
   * 值由随包注册侧显式给（见 Composition 的 `OptionalBundledModIds`）；恶意 mod
   * 自称 internal 把自己藏起来这条路照旧不通。
   */
  readonly optional: boolean
  readonly provides: readonly string[]
  /** 领域路由只看 section 是否存在，不再借用 capability id 充当标记。 */
  readonly hasAgentSection: boolean
  /** pack 目录绝对路径（Loader 据此读 manifest）。 */
  readonly specifier: string
  /**
   * **宿主盖章**的信任级，不是 manifest 自报值：随包 pack 恒 `bundled-official`，
   * 磁盘/市场 pack 只有 `marketplace-signed`（验签通过）与 `local-dev` 两档。
   * 见 {@link DesktopDiskModTrust}。
   */
  readonly trust: string
  /** managed 安装可回滚到的前一版本；无则 undefined。 */
  readonly previousVersion?: string
  /**
   * manifest 的 **`ui` 节**原始载荷（未解析）。§8.3 分节信封：宿主只搬运不解释。
   */
  readonly ui: unknown
}

/** 两段式卸载结果：`preserved` = 是否保留了盘上产物（§3.7 orphaned-but-preserved）。 */
interface DesktopAgentModUninstallResult {
  readonly id: string
  readonly preserved: boolean
}

/** managed 安装的注册表条目（版本化寻址 + 回滚 + 签名信任记账）。 */
interface DesktopAgentModInstallEntry {
  activeVersion: string
  previousVersion?: string
  trust: string
  /** marketplace-signed 时被采信的签名 keyId（审计用）。 */
  keyId?: string
  installedAt: string
}

interface DesktopAgentModRegistryFile {
  /** 已完成的一次性注册表迁移；与 settings 配置游标分开，因为两者是两份独立文件。 */
  migrations?: readonly string[]
  /** 默认关闭的随包官方 pack 中，被用户显式启用的 id。 */
  enabled?: readonly string[]
  /** 显式停用的 pack id；缺省即启用。 */
  disabled?: readonly string[]
  /** 原地登记的外部 pack 目录绝对路径（local-dev）。 */
  external?: readonly string[]
  /** managed 安装（版本化寻址）；registry v1 无此节，读时回落空表。 */
  installed?: Readonly<Record<string, DesktopAgentModInstallEntry>>
}

interface DesktopAgentModPackManifest {
  id: string
  version?: string
  displayName?: string
  description?: string
  publisher?: string
  trust?: string
  provides: readonly string[]
  hasAgentSection: boolean
  ui?: unknown
}

/** 所有随包官方能力共享的宿主无关 Mod 定义形状。 */
export interface DesktopBundledAgentModDefinition {
  readonly id: string
  readonly specifier: string
  readonly defaultEnabled: boolean
  readonly manifest: {
    readonly version: string
    readonly displayName: string
    /** 随包 mod 的 manifest 本来就有这两个字段（见各 composition/mod.ts），此前只是没被搬。 */
    readonly description?: string
    readonly publisher?: string
  }
  readonly bindings: AgentModBindings
  /** 与外部包 `module.permissions` 同一语义；缺省为空。 */
  readonly permissions?: readonly string[]
  /** 真实 Kernel capability ids；Agent 贡献不属于 capability，缺省为空。 */
  readonly provides?: readonly string[]
  /**
   * 产品壳自己解析的 `ui` 节（设置分组 / dock / 侧栏…）。
   *
   * 随包 mod 原先在三处硬写 `ui: null`，于是「装了才出现的设置页」这条能力对随包能力整体
   * 缺席——而随包恰恰是唯一能贡献工具的档位（磁盘包拿不到工具绑定）。开放它才让
   * §16.3「启用才可见、停用净退场」对随包 mod 成立。可选：不声明就还是没有 UI。
   */
  readonly ui?: unknown
}

function readManifestIdentity(raw: unknown, packDirectory: string): DesktopAgentModPackManifest {
  const parsed = parseVelarosModEnvelope(raw, { origin: packDirectory })
  if (!parsed.ok) {
    throw new AppError(
      'VALIDATION',
      parsed.diagnostics
        .map((diagnostic) => `${diagnostic.path ?? '<root>'}: ${diagnostic.message}`)
        .join('; ')
    )
  }
  // trust 与 displayName 住 agent 节（九轴 manifest 的字段）；宿主只取这两个字面值——前者决定
  // 要不要过签名门，后者是设置页「来自 <mod>」的来源标注。**不能从 module 节取 displayName**：
  // 那一节的 schema 是 strictObject（上游信封校验），多一个字段整包就拒载。
  const { agent: agentSection, module, ui } = parsed.envelope
  const agent: Record<string, unknown> = isPlainObject(agentSection) ? agentSection : {}
  const trust = agent.trust
  const displayName = agent.displayName
  const description = agent.description
  const publisher = agent.publisher
  return {
    id: module.id,
    version: module.version,
    ...(isString(displayName) && displayName.trim().length > 0
      ? { displayName: displayName.trim() }
      : {}),
    ...(isString(description) && description.trim().length > 0
      ? { description: description.trim() }
      : {}),
    ...(isString(publisher) && publisher.trim().length > 0 ? { publisher: publisher.trim() } : {}),
    ...(isString(trust) ? { trust } : {}),
    provides: module.provides.map((token) => token.id),
    hasAgentSection: agentSection !== undefined,
    // `ui` 是信封的兄弟节，不在 module 节内——从 raw 顶层取，原样透传。
    ui,
  }
}

/**
 * Agent mod pack 的磁盘读取端口。有界读取：只读那一个 manifest 文件名 + 按约定的正文资产。
 *
 * `loadBindings` 有两条显式载体：纯数据贡献只读 markdown（`ModPackTextAssets.ts`）；
 * 显式声明 command handler 的 Hook / Tool 经共用 command runtime 转为受权限门、进程约束、
 * 中止和输出上限保护的 binding。磁盘 JS 始终不 import 进 Electron 主进程。
 */
function createDesktopAgentModPackReader(
  bundledPacks: readonly DesktopBundledAgentModDefinition[] = [],
  /**
   * 磁盘 pack 的信任级解析端口（安装器所有）。缺省 = 一律 local-dev：
   * 没接上验签能力的宿主不该有能力发放 marketplace-signed，fail-closed 而不是 fail-open。
   */
  resolveDiskTrust: (packDirectory: string) => Promise<DesktopDiskModTrust> = async () =>
    'local-dev',
  externalCommandPermissions?: ExternalModCommandPermissionPort
): AgentModPackReader {
  const log = Log.tag('DesktopAgentModPackReader')
  const bundledBySpecifier = new Map(bundledPacks.map((pack) => [pack.specifier, pack]))
  return {
    readManifest: async ({ packDirectory, manifestFileName }) => {
      const bundled = bundledBySpecifier.get(packDirectory)
      if (bundled)
        return {
          module: {
            id: bundled.id,
            version: bundled.manifest.version,
            apiVersion: 1,
            provides: bundled.provides ?? [],
            requires: [],
            optionalRequires: [],
            permissions: bundled.permissions ?? [],
            isolation: 'in-process',
          },
          agent: bundled.manifest,
          ui: bundled.ui ?? null,
        }
      const raw: unknown = JSON.parse(await readFile(join(packDirectory, manifestFileName), 'utf8'))
      // 宿主盖章就在这一跳：Loader 之后只认它读到的这份 manifest，自报的 trust 到此为止。
      const trust = await resolveDiskTrust(packDirectory)
      const claimed = isPlainObject(raw) && isPlainObject(raw.agent) ? raw.agent.trust : undefined
      if (isModTrustSelfClaimAboveStamp(claimed, trust)) {
        log.warn('mods.pack_trust_demoted', { packDirectory, claimed, stamped: trust })
      }
      return stampDiskManifestTrust(raw, trust)
    },
    loadBindings: async ({ packDirectory, manifest }) => {
      const bundled = bundledBySpecifier.get(packDirectory)
      if (bundled) {
        /*
         * 官方能力 pack 已在 composition 出口给出 Agent mod 运行态绑定的同形结构。
         * Desktop 这里只负责把随包定义交给通用 reader，不另建一套绑定或装载支路。
         */
        return bundled.bindings
      }
      const textBindings =
        (await loadModPackTextBindings({ packDirectory, envelope: manifest })) ?? {}
      if (!externalCommandPermissions) return textBindings
      const toolBindings = await loadExternalModToolBindings({
        packDirectory,
        envelope: manifest,
        permissions: externalCommandPermissions,
      })
      const hookBindings = await loadExternalModHookBindings({
        packDirectory,
        envelope: manifest,
        permissions: externalCommandPermissions,
      })
      return {
        ...textBindings,
        ...toolBindings,
        ...hookBindings,
        ...(textBindings.tools || toolBindings.tools
          ? { tools: { ...textBindings.tools, ...toolBindings.tools } }
          : {}),
        ...(textBindings.hooks || hookBindings.hooks
          ? { hooks: { ...textBindings.hooks, ...hookBindings.hooks } }
          : {}),
      }
    },
  }
}

class DesktopAgentModPackStore {
  private readonly log = Log.tag('DesktopAgentModPackStore')

  /**
   * marketplace-signed 产物 list 期复验失败被隔离的记账（id → 可读原因）。
   *
   * 安装期验签是硬门（{@link installStagedPack} 直接拒装）；但盘上产物可能被安装后篡改，
   * 因此 list 期对 marketplace-signed 复验，失败即**排除出可加载清单**并在此登记原因——
   * 不静默丢弃（{@link listQuarantine} 供设置页读回）。
   */
  private quarantine = new Map<string, string>()

  public constructor(
    private readonly packsDirectory: string = storagePathService.getModPacksDir(),
    private readonly registryPath: string = storagePathService.getModRegistryPath(),
    private readonly bundledPacks: readonly DesktopBundledAgentModDefinition[] = [],
    /**
     * 哪些随包官方件是**用户可选能力**（可见、可停）——壳持有的显式名单。
     *
     * 名单住随包注册侧（Composition），不进 mod manifest：可选性是产品决定，
     * 不是 mod 的自我声明。名单外的随包件 = 基础设施，注册表不展示。
     */
    private readonly optionalBundledModIds: ReadonlySet<string> = new Set(),
    /**
     * 当前正式版明确未发布、但身份仍归官方保留的 Mod。
     *
     * 生产包不能让用户用同 id 的磁盘 pack 绕过发布清单；DEV 传空集，继续支持全量本地开发。
     */
    private readonly unpublishedBundledModIds: ReadonlySet<string> = new Set()
  ) {}

  /** 全量清单：managed 安装 ∪ legacy 平铺 ∪ external 登记，逐个现读 manifest 取身份。 */
  public async list(): Promise<readonly DesktopAgentModPackRecord[]> {
    const registry = await this.readRegistry()
    const enabled = new Set(registry.enabled ?? [])
    const disabled = new Set(registry.disabled ?? [])
    const installed = registry.installed ?? {}
    const records = new Map<string, DesktopAgentModPackRecord>()
    this.quarantine = new Map()

    // ⓪ 用户可启停的随包官方 pack。它与已安装 pack 共用 descriptor/reader/loader 路径，
    // 默认启用状态由包自身声明。
    for (const pack of this.bundledPacks) {
      records.set(pack.id, {
        id: pack.id,
        kind: 'system',
        version: pack.manifest.version,
        displayName: pack.manifest.displayName,
        description: pack.manifest.description ?? '',
        publisher: pack.manifest.publisher ?? '',
        defaultEnabled: pack.defaultEnabled,
        optional: this.optionalBundledModIds.has(pack.id),
        enabled: pack.defaultEnabled ? !disabled.has(pack.id) : enabled.has(pack.id),
        provides: pack.provides ?? [],
        hasAgentSection: true,
        specifier: pack.specifier,
        trust: 'bundled-official',
        ui: pack.ui ?? null,
      })
    }

    // ① managed 安装：注册表驱动，寻址 <id>/<activeVersion>/。
    for (const [id, entry] of Object.entries(installed)) {
      const directory = this.managedVersionDir(id, entry.activeVersion)
      const record = await this.readPackRecord(directory, 'user', disabled, entry.previousVersion)
      if (record) records.set(record.id, record)
    }

    // ② legacy 平铺：<id>/velaros.mod.json 直接落在 <id>/ 下（registry v1 遗留），managed 里没有的才收。
    for (const directory of await this.listLegacyFlatDirectories(new Set(Object.keys(installed)))) {
      const record = await this.readPackRecord(directory, 'user', disabled)
      if (record && !records.has(record.id)) records.set(record.id, record)
    }

    // ③ external 登记（local-dev 原地）：开发者自己的工作副本，同 id 时让位给它（用户手写的赢）。
    for (const directory of registry.external ?? []) {
      const record = await this.readPackRecord(directory, 'contrib', disabled)
      if (record) records.set(record.id, record)
    }

    return [...records.values()]
  }

  /** marketplace-signed 复验失败被隔离的记账（id → 可读原因）；供设置页非静默呈现。 */
  public listQuarantine(): ReadonlyMap<string, string> {
    return this.quarantine
  }

  /**
   * 一个磁盘 pack 目录的**宿主盖章信任级**（{@link DesktopDiskModTrust}）：验签通过才是
   * marketplace-signed，其余（含自封 `bundled-official`）一律 local-dev。
   *
   * 安装器是信任级的唯一 owner，所以这个判定住在这里、由 reader 注入消费——两条路径
   * （store 记录的徽章 / Loader 的门）盖同一个章，不会分叉。
   *
   * 恒不抛：manifest 读不动 / 验不过一律回最低档（fail-closed）。
   */
  public async resolveDiskTrust(packDirectory: string): Promise<DesktopDiskModTrust> {
    try {
      const identity = readManifestIdentity(await this.readManifest(packDirectory), packDirectory)
      if (identity.trust !== 'marketplace-signed') return 'local-dev'
      const verdict = await this.verifyPackSignature(packDirectory, identity)
      return stampDiskModTrust(verdict.ok)
    } catch (error) {
      // arch-guard:silent-catch-ok 读不动的目录不属本清单，降到最低档即可，诊断由 readPackRecord 出
      this.log.debug('mods.pack_trust_unresolvable', {
        packDirectory,
        error: error instanceof Error ? error.message : String(error),
      })
      return 'local-dev'
    }
  }

  public async setEnabled(id: string, enabled: boolean): Promise<boolean> {
    const bundled = this.bundledPacks.find((pack) => pack.id === id)
    if (bundled && !this.optionalBundledModIds.has(id)) {
      throw userFacingError('CONFLICT', `内置基础 Mod「${id}」不支持由用户启停。`, {
        key: 'errors.mod.bundledCannotToggle',
        params: { id },
      })
    }
    // 这道保留身份门只拦磁盘 pack / 未发布官方 id；已交付的可选随包 Mod 正是本方法要启停的对象。
    if (!bundled) this.assertPublishedBundledModId(id)
    const registry = await this.readRegistry()
    const explicitlyEnabled = new Set(registry.enabled ?? [])
    const disabled = new Set(registry.disabled ?? [])
    if (bundled?.defaultEnabled === false) {
      if (enabled) explicitlyEnabled.add(id)
      else explicitlyEnabled.delete(id)
      disabled.delete(id)
    } else if (enabled) {
      disabled.delete(id)
    } else {
      disabled.add(id)
    }
    await this.writeRegistry({
      ...registry,
      enabled: [...explicitlyEnabled],
      disabled: [...disabled],
    })
    return true
  }

  /**
   * 把旧功能自己的“已开启”位一次性折进随包 Mod 的启用表。
   *
   * 只迁 `true`：旧用户明确开启过的能力才保持开启；没用过/主动关过的用户继续吃 Mod 默认关闭。
   * marker 先与启用位同一份原子写落盘，启动中途崩溃也不会反复改判用户后续选择。
   */
  public async migrateLegacyBundledActivation(
    migrationId: string,
    id: string,
    legacyEnabled: boolean
  ): Promise<void> {
    if (this.unpublishedBundledModIds.has(id)) return

    const registry = await this.readRegistry()
    const migrations = new Set(registry.migrations ?? [])
    if (migrations.has(migrationId)) return

    const bundled = this.bundledPacks.find((pack) => pack.id === id)
    if (!bundled) throw new AppError('NOT_FOUND', `找不到待迁移的随包 Mod：${id}`)
    const enabled = new Set(registry.enabled ?? [])
    if (legacyEnabled && bundled.defaultEnabled === false) enabled.add(id)
    migrations.add(migrationId)
    await this.writeRegistry({
      ...registry,
      migrations: [...migrations],
      enabled: [...enabled],
    })
  }

  /**
   * 原地登记外部（local-dev）pack：校验有可读 manifest 后登记进注册表（不复制、不回滚）。
   *
   * 目录已在安装根下（扫描即可发现）时不重复登记，只回其描述符。
   * 声明 marketplace-signed 的目录也走签名门（原地也不给未签产物冒充签名级的口子）。
   */
  public async installFromDirectory(directory: string): Promise<DesktopAgentModPackRecord> {
    const packDirectory = resolve(directory)
    if (!isAbsolute(packDirectory)) {
      throw new AppError('VALIDATION', 'mod pack 目录必须是绝对路径')
    }
    const raw = await this.readManifest(packDirectory)
    const identity = readManifestIdentity(raw, packDirectory)
    this.assertPublishedBundledModId(identity.id)
    const keyId = await this.assertSignatureIfClaimed(packDirectory, identity)
    const trust = this.stampRecordTrust(identity, packDirectory, !!keyId)
    const registry = await this.readRegistry()
    const installedRoots = await this.listLegacyFlatDirectories(
      new Set(Object.keys(registry.installed ?? {}))
    )
    const alreadyScanned = installedRoots.includes(packDirectory)
    if (!alreadyScanned) {
      const external = new Set(registry.external ?? [])
      external.add(packDirectory)
      await this.writeRegistry({ ...registry, external: [...external] })
    }
    const disabled = new Set(registry.disabled ?? [])
    return {
      id: identity.id,
      kind: alreadyScanned ? 'user' : 'contrib',
      version: identity.version ?? '0.0.0',
      displayName: identity.displayName ?? identity.id,
      description: identity.description ?? '',
      publisher: identity.publisher ?? '',
      // 用户自己装进来的 pack 没有「出厂默认」一说——装了就是要用。
      defaultEnabled: true,
      // 非随包件的可见性由 kind 决定，可选位对它们没有意义（恒可见、恒可卸）。
      optional: false,
      enabled: !disabled.has(identity.id),
      provides: identity.provides,
      hasAgentSection: identity.hasAgentSection,
      specifier: packDirectory,
      trust,
      ui: identity.ui,
    }
  }

  /**
   * managed 安装：把一份**已下载/解压到暂存目录**的 pack 版本化落盘。
   *
   * 流程（蓝图 §3.4 discover→validate→install）：读 manifest 取身份 → **签名门**（marketplace-signed
   * 验签失败即抛 SECURITY 拒装）→ 复制到 `<id>/<version>/` → 更新注册表活跃版本（前一版本进
   * `previousVersion` 供回滚，更早的版本目录清掉，只留一档回滚窗口）。
   *
   * 「下载」这一跳不在本层：暂存目录由市场客户端（下载→解压）备好后交进来，storage 层只管落盘。
   */
  public async installStagedPack(stagingDirectory: string): Promise<DesktopAgentModPackRecord> {
    const source = resolve(stagingDirectory)
    const raw = await this.readManifest(source)
    const identity = readManifestIdentity(raw, source)
    const id = assertSafeSegment(identity.id, 'mod id')
    this.assertPublishedBundledModId(id)
    const version = assertSafeSegment(identity.version ?? '0.0.0', 'mod 版本')
    // 签名门：marketplace-signed 未过验签一律拒装（不静默降级为 local-dev）。
    const keyId = await this.assertSignatureIfClaimed(source, identity)
    const trust = this.stampRecordTrust(identity, source, !!keyId)

    const targetDir = this.managedVersionDir(id, version)
    await rm(targetDir, { recursive: true, force: true })
    await mkdir(targetDir, { recursive: true })
    await cp(source, targetDir, { recursive: true })

    const registry = await this.readRegistry()
    const installed = { ...(registry.installed ?? {}) }
    const prior = installed[id]
    // 回滚窗口只留一档：装新版时把「更早的那档」目录清掉，当前活跃版本降为 previousVersion。
    if (prior && prior.previousVersion && prior.previousVersion !== version) {
      await rm(this.managedVersionDir(id, prior.previousVersion), { recursive: true, force: true })
    }
    installed[id] = {
      activeVersion: version,
      ...(prior && prior.activeVersion !== version ? { previousVersion: prior.activeVersion } : {}),
      trust,
      ...(keyId ? { keyId } : {}),
      installedAt: new Date().toISOString(),
    }
    await this.writeRegistry({ ...registry, installed })

    const disabled = new Set(registry.disabled ?? [])
    return {
      id,
      kind: 'user',
      version,
      displayName: identity.displayName ?? id,
      description: identity.description ?? '',
      publisher: identity.publisher ?? '',
      defaultEnabled: true,
      optional: false,
      enabled: !disabled.has(id),
      provides: identity.provides,
      hasAgentSection: identity.hasAgentSection,
      specifier: targetDir,
      trust,
      ...(installed[id].previousVersion ? { previousVersion: installed[id].previousVersion } : {}),
      ui: identity.ui,
    }
  }

  /**
   * 回滚：把活跃版本切回 `previousVersion`（目录已保留），当前版本降为可再回滚档。
   * 无前一版本时抛 UNAVAILABLE。
   */
  public async rollback(id: string): Promise<DesktopAgentModPackRecord> {
    const registry = await this.readRegistry()
    const installed = { ...(registry.installed ?? {}) }
    const entry = installed[id]
    if (!entry || !entry.previousVersion) {
      throw userFacingError('UNAVAILABLE', `mod「${id}」没有可回滚的前一版本`, {
        key: 'errors.mod.noRollbackTarget',
        params: { id },
      })
    }
    const target = entry.previousVersion
    // 顺序铁律：**先验证回滚目标可用，再动注册表**。反过来写的话，目标目录缺失或（对
    // marketplace-signed）复验不过时，注册表已经指向了一个装不起来的版本——mod 直接从 list()
    // 里消失，用户看到的是「回滚报错 + mod 不见了」，且只能靠再回滚一次撞回去。
    const directory = this.managedVersionDir(id, target)
    const disabled = new Set(registry.disabled ?? [])
    const record = await this.readPackRecord(directory, 'user', disabled, entry.activeVersion)
    if (!record) {
      throw userFacingError('UNAVAILABLE', `回滚目标版本 ${target} 的产物目录已缺失`, {
        key: 'errors.mod.rollbackArtifactMissing',
        params: { id, version: target },
      })
    }

    installed[id] = {
      ...entry,
      activeVersion: target,
      previousVersion: entry.activeVersion,
      installedAt: new Date().toISOString(),
    }
    await this.writeRegistry({ ...registry, installed })
    return record
  }

  /**
   * 两段式卸载的**第二段**（蓝图 §3.7）：第一段停用（`setEnabled(id,false)`）由 service/UI 先做。
   *
   * - `clearData: false`（默认，「留着我的东西」）：解除登记 + **保留盘上产物**（可重装/数据存活）。
   * - `clearData: true`（用户显式确认清理）：解除登记 + 删除全部 managed 版本目录。
   *
   * external（local-dev 原地）只解除登记，绝不删开发者自己的工作目录。
   * 永不静默硬删：默认保留，删除只在 clearData 显式为真时发生。
   */
  public async uninstall(
    id: string,
    options: { clearData?: boolean } = {}
  ): Promise<DesktopAgentModUninstallResult> {
    if (this.bundledPacks.some((pack) => pack.id === id)) {
      throw userFacingError('VALIDATION', `随包官方 mod「${id}」只能停用，不能卸载`, {
        key: 'errors.mod.bundledCannotUninstall',
        params: { id },
      })
    }
    const clearData = !!options.clearData
    const registry = await this.readRegistry()
    const installed = { ...(registry.installed ?? {}) }
    // 解除 external 登记（按 id 现读匹配；读不动的目录保守保留）。
    const remainingExternal: string[] = []
    for (const dir of registry.external ?? []) {
      let matches = false
      try {
        const identity = readManifestIdentity(await this.readManifest(dir), dir)
        matches = identity.id === id
      } catch {
        matches = false
      }
      if (!matches) remainingExternal.push(dir)
    }

    const hadManaged = Object.hasOwn(installed, id)
    delete installed[id]
    if (clearData && hadManaged) {
      await rm(this.managedPackDir(id), { recursive: true, force: true })
    }

    await this.writeRegistry({
      ...registry,
      installed,
      external: remainingExternal,
    })
    return { id, preserved: !clearData }
  }

  private async readPackRecord(
    packDirectory: string,
    kind: DesktopAgentModPackRecord['kind'],
    disabled: ReadonlySet<string>,
    previousVersion?: string
  ): Promise<DesktopAgentModPackRecord | undefined> {
    try {
      const identity = readManifestIdentity(await this.readManifest(packDirectory), packDirectory)
      if (this.unpublishedBundledModIds.has(identity.id)) {
        this.log.warn('mods.unpublished_official_id_ignored', {
          packDirectory,
          modId: identity.id,
        })
        return undefined
      }
      // marketplace-signed 复验：安装后被篡改的产物在此隔离（不静默丢弃，记账供设置页读回）。
      let signatureVerified = false
      if (identity.trust === 'marketplace-signed') {
        const verified = await this.verifyPackSignature(packDirectory, identity)
        if (!verified.ok) {
          this.quarantine.set(identity.id, verified.reason)
          this.log.warn('mods.pack_signature_quarantined', {
            packDirectory,
            modId: identity.id,
            reason: verified.reason,
          })
          return undefined
        }
        signatureVerified = true
      }
      return {
        id: identity.id,
        kind,
        version: identity.version ?? '0.0.0',
        displayName: identity.displayName ?? identity.id,
        description: identity.description ?? '',
        publisher: identity.publisher ?? '',
        defaultEnabled: true,
        optional: false,
        enabled: !disabled.has(identity.id),
        provides: identity.provides,
        hasAgentSection: identity.hasAgentSection,
        specifier: packDirectory,
        trust: this.stampRecordTrust(identity, packDirectory, signatureVerified),
        ...(previousVersion ? { previousVersion } : {}),
        ui: identity.ui,
      }
    } catch (error) {
      // 目录里没有 Agent 轴 manifest（或读不动）不是错误：它不属本清单，留 debug 痕即可。
      this.log.debug('mods.pack_manifest_unreadable', {
        packDirectory,
        error: error instanceof Error ? error.message : String(error),
      })
      return undefined
    }
  }

  /** 给一条磁盘 pack 记录盖章，并把「自封了更高档」这件事记成 warn（降级不拒载）。 */
  private stampRecordTrust(
    identity: DesktopAgentModPackManifest,
    packDirectory: string,
    signatureVerified: boolean
  ): DesktopDiskModTrust {
    const trust = stampDiskModTrust(signatureVerified)
    if (isModTrustSelfClaimAboveStamp(identity.trust, trust)) {
      this.log.warn('mods.pack_trust_demoted', {
        packDirectory,
        modId: identity.id,
        claimed: identity.trust,
        stamped: trust,
      })
    }
    return trust
  }

  private assertPublishedBundledModId(id: string): void {
    const bundled = this.bundledPacks.some((pack) => pack.id === id)
    if (!bundled && !this.unpublishedBundledModIds.has(id) && id !== BuiltinAgentModId) return

    throw new AppError(
      'CONFLICT',
      `Mod id「${id}」由当前 Desktop 的内置 Mod 保留，外部包不能覆盖。`
    )
  }

  private async readManifest(packDirectory: string): Promise<unknown> {
    const raw = await readFile(join(packDirectory, VelarosModManifestFileName), 'utf8')
    return JSON.parse(raw)
  }

  /**
   * marketplace-signed 声明的产物必须过签名门：读 sidecar → 算产物摘要 → 验签。
   * 成功回被采信的 keyId；失败抛 SECURITY 可读诊断。非 marketplace-signed 回 undefined（不设门）。
   */
  private async assertSignatureIfClaimed(
    packDirectory: string,
    identity: DesktopAgentModPackManifest
  ): Promise<string | undefined> {
    if (identity.trust !== 'marketplace-signed') return undefined
    const verdict = await this.verifyPackSignature(packDirectory, identity)
    if (!verdict.ok) {
      throw new AppError(
        'SECURITY',
        `mod「${identity.id}」声明 marketplace-signed 但验签未通过：${verdict.reason}`
      )
    }
    return verdict.keyId
  }

  private async verifyPackSignature(
    packDirectory: string,
    identity: DesktopAgentModPackManifest
  ): Promise<{ ok: true; keyId: string } | { ok: false; reason: string }> {
    let signatureRaw: unknown
    try {
      const raw = await readFile(join(packDirectory, ModSignatureFileName), 'utf8')
      signatureRaw = JSON.parse(raw)
    } catch {
      return { ok: false, reason: `缺少签名文件 ${ModSignatureFileName}` }
    }
    const signature = parseModSignatureFile(signatureRaw)
    if (!signature) return { ok: false, reason: `${ModSignatureFileName} 形态非法` }
    let artifactDigest: string
    try {
      artifactDigest = computeModArtifactDigest(await this.readPackEntries(packDirectory))
    } catch (error) {
      // 产物本身不可无歧义摘要（符号链接 / 非常规文件 / 路径含控制字符）：按验签不通过处理，
      // 原因照原样带出去走隔离，而不是上抛成「目录读不动」把诊断丢掉。
      return { ok: false, reason: error instanceof Error ? error.message : String(error) }
    }
    const verdict = verifyModSignature({
      signature,
      expectedModId: identity.id,
      expectedVersion: identity.version ?? '0.0.0',
      artifactDigest,
    })
    return verdict.ok ? { ok: true, keyId: verdict.keyId } : { ok: false, reason: verdict.reason }
  }

  /**
   * 递归读出 pack 目录内全部文件（相对 POSIX 路径 + 字节），供产物摘要计算。
   *
   * **符号链接（以及 fifo / socket / 设备等非常规文件）一律拒绝。** `readdir` 不跟随链接，
   * 链接既不会被遍历也不会进摘要——放行等于「摘要不覆盖全部内容」，而摘要覆盖全部内容正是签名
   * 这套机制的价值前提：一个已验签的官方包只要本地补一条软链，摘要不变、验签照过，装载时读到的
   * 内容却变了（签名可绕 + 顺带一条任意文件读）。
   *
   * 与挡控制字符同一个判断：选**拒绝**而不是「把链接目标纳入摘要」——合法 pack 从不含符号链接，
   * 拒绝对真实产物零影响；纳入摘要只堵得住篡改，堵不住越界读那条路。
   */
  private async readPackEntries(packDirectory: string): Promise<readonly ModArtifactEntry[]> {
    const entries: ModArtifactEntry[] = []
    const walk = async (dir: string): Promise<void> => {
      const dirents = await readdir(dir, { withFileTypes: true })
      for (const dirent of dirents) {
        const abs = join(dir, dirent.name)
        const rel = relative(packDirectory, abs).split(sep).join('/')
        if (dirent.isSymbolicLink()) {
          throw new AppError(
            'SECURITY',
            `mod 产物「${rel}」是符号链接，不允许出现在待签名的 pack 目录内。`
          )
        }
        if (dirent.isDirectory()) {
          await walk(abs)
        } else if (dirent.isFile()) {
          entries.push({ path: rel, bytes: await readFile(abs) })
        } else {
          throw new AppError(
            'SECURITY',
            `mod 产物「${rel}」不是常规文件或目录，无法无歧义地纳入签名摘要。`
          )
        }
      }
    }
    await walk(packDirectory)
    return entries
  }

  /** managed pack 的容器目录（内含各版本子目录）。 */
  private managedPackDir(id: string): string {
    return join(this.packsDirectory, assertSafeSegment(id, 'mod id'))
  }

  /** managed pack 某版本的目录 `<id>/<version>/`。 */
  private managedVersionDir(id: string, version: string): string {
    return join(this.managedPackDir(id), assertSafeSegment(version, 'mod 版本'))
  }

  /**
   * 单个资产文件的**有界读取**（`ui` 节 T2 / T3 渲染档的 `entry` 用）。
   *
   * 词法层的越界判定归 kernel 层纯解析器（`resolveModPackAssetPath`），但纯函数看不见文件系统，
   * 挡不住「包内一个名为 `panel.js`、实指 `~/.ssh/id_rsa` 的软链」——真实路径的包含校验只能落在
   * 这一层，所以 `packDirectory` 是**必传**参数，不给调用方留「忘了校验」的口子（同 storage 边界的
   * `resolveExternalModCommandEntry` 一个写法）。
   */
  public async readPackAsset(packDirectory: string, absolutePath: string): Promise<string> {
    const canonicalRoot = await realpath(packDirectory)
    const canonicalTarget = await realpath(absolutePath)
    const inside = relative(canonicalRoot, canonicalTarget)
    if (inside.length === 0 || inside.startsWith('..') || isAbsolute(inside)) {
      throw new AppError(
        'SECURITY',
        'mod 资产入口的真实路径越出了 pack 目录（符号链接逃逸）。',
        undefined,
        { packDirectory, absolutePath }
      )
    }
    return readFile(canonicalTarget, 'utf8')
  }

  /**
   * legacy 平铺目录扫描：`<id>/velaros.mod.json` 直接落在 `<id>/` 下的老结构。
   *
   * 排除：dot-prefixed 目录（暂存/隐藏）、managed 安装的容器目录（那是版本子目录的容器，
   * 不是 pack 目录本身）。
   */
  private async listLegacyFlatDirectories(
    managedIds: ReadonlySet<string>
  ): Promise<readonly string[]> {
    try {
      const dirents = await readdir(this.packsDirectory, { withFileTypes: true })
      return dirents
        .filter((entry) => entry.isDirectory())
        .filter((entry) => !entry.name.startsWith('.'))
        .filter((entry) => !managedIds.has(entry.name))
        .map((entry) => join(this.packsDirectory, entry.name))
    } catch {
      return []
    }
  }

  /**
   * 注册表读取：**只有「文件不存在」才允许回落空表**，其余一律 fail-closed。
   *
   * 这里是安装态（installed/enabled/disabled/external）的唯一权威源。旧实现把整段
   * try 的 catch 写成 `return {}`，于是「首次启动没有文件」（正确）和「文件损坏 / 读不动」
   * （灾难）共用同一个出口：半截 JSON 会被当成空表，用户装过的全部 Mod、启停设置、
   * 外部登记目录一次清空，且没有任何日志。参照 {@link ChatFolderRegistryStore} 的权威读：
   * 不能把「权威源失效」降级成「本来就是空的」。
   */
  private async readRegistry(): Promise<DesktopAgentModRegistryFile> {
    let raw: string
    try {
      raw = await readFile(this.registryPath, 'utf8')
    } catch (error) {
      // 首次启动尚未落盘 —— 唯一允许回落空表的分支。
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
      this.log.error('mods.registry_unreadable', { error, registryPath: this.registryPath })
      throw userFacingError(
        'STORAGE',
        `无法读取 mod 注册表，已拒绝以空表继续（否则会清空全部安装态）。请备份并修复 ${this.registryPath} 后重启 VelarOS。`,
        { key: 'errors.mod.registryUnreadable', params: { path: this.registryPath } },
        { cause: error }
      )
    }

    let record: unknown
    try {
      record = JSON.parse(raw)
    } catch (error) {
      this.log.error('mods.registry_corrupted', { error, registryPath: this.registryPath })
      throw userFacingError(
        'STORAGE',
        `mod 注册表 JSON 已损坏，已拒绝以空表继续（否则会清空全部安装态）。请备份并修复 ${this.registryPath} 后重启 VelarOS。`,
        { key: 'errors.mod.registryCorrupted', params: { path: this.registryPath } },
        { cause: error }
      )
    }

    if (!isPlainObject(record)) {
      this.log.error('mods.registry_corrupted', { registryPath: this.registryPath })
      throw userFacingError(
        'STORAGE',
        `mod 注册表顶层不是对象，已拒绝以空表继续（否则会清空全部安装态）。请备份并修复 ${this.registryPath} 后重启 VelarOS。`,
        { key: 'errors.mod.registryShapeInvalid', params: { path: this.registryPath } }
      )
    }

    // 顶层结构合法后，各节缺失/类型不对仍走宽容读：那是版本演进，不是损坏。
    return {
      ...(isArray(record.migrations)
        ? { migrations: record.migrations.filter((id): id is string => isString(id)) }
        : {}),
      ...(isArray(record.enabled)
        ? { enabled: record.enabled.filter((id): id is string => isString(id)) }
        : {}),
      ...(isArray(record.disabled)
        ? { disabled: record.disabled.filter((id): id is string => isString(id)) }
        : {}),
      ...(isArray(record.external)
        ? { external: record.external.filter((path): path is string => isString(path)) }
        : {}),
      // registry v1 无 installed 节：宽容读，回落空表（一次性平滑，不需要迁移器改盘）。
      ...(isPlainObject(record.installed)
        ? { installed: this.normalizeInstalled(record.installed) }
        : {}),
    }
  }

  private normalizeInstalled(
    raw: Record<string, unknown>
  ): Record<string, DesktopAgentModInstallEntry> {
    const out: Record<string, DesktopAgentModInstallEntry> = {}
    for (const [id, value] of Object.entries(raw)) {
      if (!isPlainObject(value)) continue
      if (!isString(value.activeVersion)) continue
      out[id] = {
        activeVersion: value.activeVersion,
        ...(isString(value.previousVersion) ? { previousVersion: value.previousVersion } : {}),
        trust: isString(value.trust) ? value.trust : 'local-dev',
        ...(isString(value.keyId) ? { keyId: value.keyId } : {}),
        installedAt: isString(value.installedAt) ? value.installedAt : '',
      }
    }
    return out
  }

  private async writeRegistry(registry: DesktopAgentModRegistryFile): Promise<void> {
    await mkdir(this.packsDirectory, { recursive: true })
    const clean: DesktopAgentModRegistryFile = {
      ...(registry.migrations && registry.migrations.length > 0
        ? { migrations: registry.migrations }
        : {}),
      ...(registry.enabled && registry.enabled.length > 0 ? { enabled: registry.enabled } : {}),
      ...(registry.disabled && registry.disabled.length > 0 ? { disabled: registry.disabled } : {}),
      ...(registry.external && registry.external.length > 0 ? { external: registry.external } : {}),
      ...(registry.installed && Object.keys(registry.installed).length > 0
        ? { installed: registry.installed }
        : {}),
    }
    // 必须原子写（临时文件 + rename）：直写会在进程被杀时留下半截 JSON，
    // 而注册表是安装态的唯一权威源，半截 JSON 等于全部安装态不可读。
    await writeJsonFileAtomically(this.registryPath, clean, { space: 2, trailingNewline: true })
  }
}

export { createDesktopAgentModPackReader, DesktopAgentModPackStore }
export type { DesktopAgentModPackRecord, DesktopAgentModUninstallResult }
