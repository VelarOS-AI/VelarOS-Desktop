import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

import type {
  AgentModBindings,
  AgentModPackDescriptorLike,
  AgentModPackReader,
} from '@velaros-ai/agent'
import { AgentModPackProvidesId, VelarosModManifestFileName } from '@velaros-ai/agent/protocol'
import { isArray, isPlainObject, isString, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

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
  readonly enabled: boolean
  readonly provides: readonly string[]
  /** pack 目录绝对路径（Loader 据此读 manifest）。 */
  readonly specifier: string
  /** manifest 声明的信任级（`bundled-official`/`marketplace-signed`/`local-dev`）；缺省 `local-dev`。 */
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
  trust?: string
  ui?: unknown
}

/** 所有随包官方能力共享的宿主无关 Mod 定义形状。 */
interface DesktopBundledAgentModDefinition {
  readonly id: string
  readonly specifier: string
  readonly defaultEnabled: boolean
  readonly manifest: {
    readonly version: string
    readonly displayName: string
  }
  readonly bindings: AgentModBindings
}

function readManifestIdentity(raw: unknown, packDirectory: string): DesktopAgentModPackManifest {
  if (!isPlainObject(raw)) {
    throw new AppError('VALIDATION', `${packDirectory} 的 velaros.mod.json 不是对象`)
  }
  // 分节信封(velaros.mod.json):身份住 module 节;宿主只读 module 节,agent 节归领域 Loader。
  const manifest = raw.module
  if (!isPlainObject(manifest)) {
    throw new AppError('VALIDATION', `${packDirectory} 的 velaros.mod.json 缺少 module 节`)
  }
  const id = manifest.id
  if (!isString(id) || id.trim().length === 0) {
    throw new AppError('VALIDATION', `${packDirectory} 的 module 节缺少 id`)
  }
  // trust 与 displayName 住 agent 节（九轴 manifest 的字段）；宿主只取这两个字面值——前者决定
  // 要不要过签名门，后者是设置页「来自 <mod>」的来源标注。**不能从 module 节取 displayName**：
  // 那一节的 schema 是 strictObject（上游信封校验），多一个字段整包就拒载。
  const agentSection = raw.agent
  const agent: Record<string, unknown> = isPlainObject(agentSection) ? agentSection : {}
  const trust = agent.trust
  const displayName = agent.displayName
  return {
    id: id.trim(),
    ...(isString(manifest.version) ? { version: manifest.version } : {}),
    ...(isString(displayName) && displayName.trim().length > 0
      ? { displayName: displayName.trim() }
      : {}),
    ...(isString(trust) ? { trust } : {}),
    // `ui` 是信封的兄弟节，不在 module 节内——从 raw 顶层取，原样透传。
    ui: raw.ui,
  }
}

/**
 * Agent mod pack 的磁盘读取端口。有界读取：只读那一个 manifest 文件名 + 按约定的正文资产。
 *
 * `loadBindings` **只读文本、不执行代码**（约定与安全边界见 `ModPackTextAssets.ts`）：装一个技能
 * 不该被迫等于装一段代码，因此纯数据 pack 的正文走「按轴放 markdown」这条通道，
 * 而不是让市场产物携带 JS 入口。
 */
function createDesktopAgentModPackReader(
  bundledPacks: readonly DesktopBundledAgentModDefinition[] = []
): AgentModPackReader {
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
            provides: [bundled.id, AgentModPackProvidesId],
            requires: [],
            optionalRequires: [],
            permissions: [],
            isolation: 'in-process',
          },
          agent: bundled.manifest,
          ui: null,
        }
      const raw = await readFile(join(packDirectory, manifestFileName), 'utf8')
      return JSON.parse(raw)
    },
    loadBindings: ({ packDirectory, manifest }) => {
      const bundled = bundledBySpecifier.get(packDirectory)
      if (bundled) {
        /*
         * 官方 game pack 已在 composition 出口给出 Agent mod 运行态绑定的同形结构。
         * Desktop 这里只负责把随包定义交给通用 reader，不另建一套绑定或装载支路。
         */
        return bundled.bindings
      }
      return loadModPackTextBindings({ packDirectory, envelope: manifest })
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
    private readonly bundledPacks: readonly DesktopBundledAgentModDefinition[] = []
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
        enabled: pack.defaultEnabled ? !disabled.has(pack.id) : enabled.has(pack.id),
        provides: [AgentModPackProvidesId],
        specifier: pack.specifier,
        trust: 'bundled-official',
        ui: null,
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

  public async setEnabled(id: string, enabled: boolean): Promise<boolean> {
    const registry = await this.readRegistry()
    const explicitlyEnabled = new Set(registry.enabled ?? [])
    const disabled = new Set(registry.disabled ?? [])
    const bundled = this.bundledPacks.find((pack) => pack.id === id)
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
    await this.assertSignatureIfClaimed(packDirectory, identity)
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
      enabled: !disabled.has(identity.id),
      provides: [AgentModPackProvidesId],
      specifier: packDirectory,
      trust: identity.trust ?? 'local-dev',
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
    const version = assertSafeSegment(identity.version ?? '0.0.0', 'mod 版本')
    // 签名门：marketplace-signed 未过验签一律拒装（不静默降级为 local-dev）。
    const keyId = await this.assertSignatureIfClaimed(source, identity)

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
      trust: identity.trust ?? 'local-dev',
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
      enabled: !disabled.has(id),
      provides: [AgentModPackProvidesId],
      specifier: targetDir,
      trust: identity.trust ?? 'local-dev',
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
      throw new AppError('UNAVAILABLE', `mod「${id}」没有可回滚的前一版本`)
    }
    const target = entry.previousVersion
    // 顺序铁律：**先验证回滚目标可用，再动注册表**。反过来写的话，目标目录缺失或（对
    // marketplace-signed）复验不过时，注册表已经指向了一个装不起来的版本——mod 直接从 list()
    // 里消失，用户看到的是「回滚报错 + mod 不见了」，且只能靠再回滚一次撞回去。
    const directory = this.managedVersionDir(id, target)
    const disabled = new Set(registry.disabled ?? [])
    const record = await this.readPackRecord(directory, 'user', disabled, entry.activeVersion)
    if (!record) {
      throw new AppError('UNAVAILABLE', `回滚目标版本 ${target} 的产物目录已缺失`)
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
      throw new AppError('VALIDATION', `随包官方 mod「${id}」只能停用，不能卸载`)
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
      // marketplace-signed 复验：安装后被篡改的产物在此隔离（不静默丢弃，记账供设置页读回）。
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
      }
      return {
        id: identity.id,
        kind,
        version: identity.version ?? '0.0.0',
        displayName: identity.displayName ?? identity.id,
        enabled: !disabled.has(identity.id),
        provides: [AgentModPackProvidesId],
        specifier: packDirectory,
        trust: identity.trust ?? 'local-dev',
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
    const entries = await this.readPackEntries(packDirectory)
    const verdict = verifyModSignature({
      signature,
      expectedModId: identity.id,
      expectedVersion: identity.version ?? '0.0.0',
      artifactDigest: computeModArtifactDigest(entries),
    })
    return verdict.ok ? { ok: true, keyId: verdict.keyId } : { ok: false, reason: verdict.reason }
  }

  /** 递归读出 pack 目录内全部文件（相对 POSIX 路径 + 字节），供产物摘要计算。 */
  private async readPackEntries(packDirectory: string): Promise<readonly ModArtifactEntry[]> {
    const entries: ModArtifactEntry[] = []
    const walk = async (dir: string): Promise<void> => {
      const dirents = await readdir(dir, { withFileTypes: true })
      for (const dirent of dirents) {
        const abs = join(dir, dirent.name)
        if (dirent.isDirectory()) {
          await walk(abs)
        } else if (dirent.isFile()) {
          const rel = relative(packDirectory, abs).split(sep).join('/')
          entries.push({ path: rel, bytes: await readFile(abs) })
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
   * 单个资产文件的**有界读取**（`ui` 节 T2 渲染档的 `entry` 用）。路径合法性归 kernel 层纯解析器。
   */
  public async readPackAsset(absolutePath: string): Promise<string> {
    return readFile(absolutePath, 'utf8')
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

  private async readRegistry(): Promise<DesktopAgentModRegistryFile> {
    try {
      const raw = await readFile(this.registryPath, 'utf8')
      const record: unknown = JSON.parse(raw)
      if (!isPlainObject(record)) return {}
      return {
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
    } catch {
      return {}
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
      ...(registry.enabled && registry.enabled.length > 0 ? { enabled: registry.enabled } : {}),
      ...(registry.disabled && registry.disabled.length > 0 ? { disabled: registry.disabled } : {}),
      ...(registry.external && registry.external.length > 0 ? { external: registry.external } : {}),
      ...(registry.installed && Object.keys(registry.installed).length > 0
        ? { installed: registry.installed }
        : {}),
    }
    await writeFile(this.registryPath, `${JSON.stringify(clean, null, 2)}\n`, 'utf8')
  }
}

export { createDesktopAgentModPackReader, DesktopAgentModPackStore }
export type { DesktopAgentModPackRecord, DesktopAgentModUninstallResult }
