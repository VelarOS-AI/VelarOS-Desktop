import { createHash } from 'node:crypto'

import { isArray, isNull, Log, toNullable, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { asRecord, readString } from '@velaros-ai/core/utils/unknownJsonRecord'

import type {
  DesktopModMarketArea,
  DesktopModMarketCatalog,
  DesktopModMarketEntry,
} from '@velaros/ipc'

import {
  clearModMarketStaging,
  type ModMarketStagingInput,
  readModMarketLocalResource,
  stageModMarketPack,
} from '../storage/kernel/ModMarketStaging'
import type { ModPackTextAssetAxis } from '../storage/kernel/ModPackTextAssets'

/**
 * **市场客户端（技能 / 自定义 agent 共用一份）** —— 蓝图 §8.4 收敛表：三市场归一到唯一安装器。
 *
 * 收敛前每个市场自带一套「下载 → 写自己的文件仓库」，于是签名、版本化寻址、回滚、两段式卸载
 * 各自缺席。收敛后本客户端只负责**市场那一段**（清单 / 下载 / 校验和 / 安装状态），落盘全部交
 * `installStagedPack`：产物以 mod pack 形态进盘，因此自动获得版本化寻址 + 一档回滚窗口 +
 * 两段式卸载，并在声明 `marketplace-signed` 时过 Ed25519 签名门。
 *
 * 三条纪律：
 * 1. **一个机制两个领域**：`area` 只换清单文件名 / 落哪根轴 / id 前缀；用户视图照旧按领域分
 *    （技能页是技能页，agents 页是 agents 页），普通用户不被强加「mod」两个字（§3.5）。
 * 2. **未签名产物不冒充签名**：裸 md 产物合成的 pack 声明 `local-dev`，市场卡标「未签名来源」。
 * 3. **零 Electron**：IO 与安装口全注入，构造级探针（`check:mod-installer`）可 bun 直驱。
 */

/** 市场产物远端清单条目：`{ id, name, description, version, file, sha256? }`。 */
interface RemoteMarketEntry {
  id: string
  name: string
  description: string
  version: string
  file: string
  sha256?: string
}

interface ModMarketAreaProfile {
  /** 远端清单文件名。 */
  manifestFile: string
  /** 清单里承载条目数组的键。 */
  manifestKey: string
  /** 产物落哪根贡献轴。 */
  axis: ModPackTextAssetAxis
  /** 合成 pack 的 mod id 前缀（与用户面 id 分离：`market.skill.<id>`）。 */
  modIdPrefix: string
  /** 错误码前缀（沿用既有 `skill-*` / `agent-*` 码，设置页文案不必重写）。 */
  errorPrefix: string
  /** 市场根地址的环境变量（本地 file:// 验证用）。 */
  baseEnvVar: string
}

const ModMarketAreaProfiles = {
  skill: {
    manifestFile: 'skills-manifest.json',
    manifestKey: 'skills',
    axis: 'skills',
    modIdPrefix: 'market.skill.',
    errorPrefix: 'skill',
    baseEnvVar: 'VELAROS_SKILL_MARKET_BASE',
  },
  agent: {
    manifestFile: 'agents-manifest.json',
    manifestKey: 'agents',
    axis: 'subAgentTypes',
    modIdPrefix: 'market.agent.',
    errorPrefix: 'agent',
    baseEnvVar: 'VELAROS_AGENT_MARKET_BASE',
  },
} as const satisfies Record<DesktopModMarketArea, ModMarketAreaProfile>

const DefaultMarketBase = 'https://github.com/Error-Zhang/VelarOS-Desktop/releases/latest/download'

/** 已装 pack 的窄视图（安装状态 / 回滚窗口只需要这三件）。 */
interface InstalledPackView {
  id: string
  version: string
  previousVersion?: string
}

/**
 * 唯一安装器的窄端口（`DesktopModService` 原样满足）。
 *
 * 只列市场需要的四件事：装、列、卸。**下载不在安装器里，落盘不在市场里**——这条分工是
 * 「一个安装器」得以成立的原因。
 */
interface ModMarketInstallerPort {
  installStagedPack(stagingDirectory: string): Promise<{ pack: InstalledPackView }>
  listPacks(): Promise<{ packs: readonly InstalledPackView[] }>
  uninstall(
    id: string,
    options?: { clearData?: boolean }
  ): Promise<{ id: string; preserved: boolean }>
}

interface ModMarketClientDependencies {
  area: DesktopModMarketArea
  installer: ModMarketInstallerPort
  /** 暂存根（缺省住安装根下的点目录）。 */
  stagingRoot: () => string
  marketBase?: () => string
  fetchImpl?: typeof fetch
  now?: () => number
}

type MarketInstallState = NonNullable<DesktopModMarketEntry['install']>

class ModMarketClient {
  private readonly log = Log.tag('ModMarketClient')
  private readonly profile: ModMarketAreaProfile
  private readonly installer: ModMarketInstallerPort
  private readonly stagingRoot: () => string
  private readonly marketBase: () => string
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly installStates = new Map<string, MarketInstallState>()
  private readonly listeners = new Set<() => void>()

  public constructor(dependencies: ModMarketClientDependencies) {
    this.profile = ModMarketAreaProfiles[dependencies.area]
    this.installer = dependencies.installer
    this.stagingRoot = dependencies.stagingRoot
    this.marketBase =
      dependencies.marketBase ??
      (() => process.env[this.profile.baseEnvVar]?.trim() || DefaultMarketBase)
    this.fetchImpl = dependencies.fetchImpl ?? fetch
    this.now = dependencies.now ?? Date.now
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** 合成 pack 的 mod id（市场产物的落盘身份，与用户面 id 分离）。 */
  public toModId(artifactId: string): string {
    return `${this.profile.modIdPrefix}${artifactId.trim()}`
  }

  /**
   * 市场目录 = 远端清单 × 已装 pack 清单。
   *
   * 端点没配置时**不发请求**、回 `available:false`（调用方据此禁用入口），而不是抛错——
   * 「市场没开」与「市场坏了」是两件事，混在一起用户只会看到一个假故障。
   */
  public async listCatalog(): Promise<DesktopModMarketCatalog> {
    if (!this.marketBase().trim()) return { generatedAt: this.now(), available: false, entries: [] }

    const remote = await this.fetchManifest()
    const installed = new Map(
      (await this.installer.listPacks()).packs.map((pack) => [pack.id, pack])
    )

    return {
      generatedAt: this.now(),
      available: true,
      entries: remote.map((entry): DesktopModMarketEntry => {
        const modId = this.toModId(entry.id)
        const local = installed.get(modId)
        const installState = !local
          ? 'not-installed'
          : local.version && local.version !== entry.version
            ? 'update-available'
            : 'installed'
        const install = this.installStates.get(entry.id)
        return {
          id: entry.id,
          name: entry.name,
          description: entry.description,
          version: entry.version,
          installState,
          modId,
          // 裸 md 产物走免签名档；带签名的整包分发是另一条通道（届时读 pack 自己的声明）。
          trust: 'local-dev',
          installedVersion: toNullable(local?.version),
          previousVersion: toNullable(local?.previousVersion),
          install: toOptional(install),
        }
      }),
    }
  }

  /**
   * 安装：下载产物 → 校验和 → 合成 pack 暂存 → 交唯一安装器落盘（版本化 + 可回滚）。
   *
   * 失败不抛给调用方（IPC 是 fire-and-forget），而是落成条目上的 `failed` 状态经订阅推送——
   * 市场卡因此能显示「为什么装不上」，而不是静默什么都没发生。
   */
  public async install(artifactId: string): Promise<void> {
    const id = artifactId.trim()
    this.setInstallState(id, { phase: 'installing' })
    let stagingDirectory: Nullable<string> = null
    try {
      const entry = (await this.fetchManifest()).find((candidate) => candidate.id === id)
      if (!entry) {
        throw new AppError('VALIDATION', `${this.profile.errorPrefix}-market-entry-missing`)
      }
      // 子 agent 类型缺 description 即不落地（防滥用闸门），装了也不会出现在列表里——
      // 与其让用户对着「装好了但看不见」发懵，不如在这里就说清楚清单不合法。
      if (this.profile.axis === 'subAgentTypes' && !entry.description.trim()) {
        throw new AppError('VALIDATION', `${this.profile.errorPrefix}-manifest-invalid`)
      }

      const body = await this.readTextResource(entry.file)
      this.verifyChecksum(body, entry.sha256)

      const staging: ModMarketStagingInput = {
        stagingRoot: this.stagingRoot(),
        modId: this.toModId(id),
        version: entry.version,
        displayName: entry.name,
        description: entry.description,
        axis: this.profile.axis,
        entryKey: id,
        body,
      }
      stagingDirectory = await stageModMarketPack(staging)
      await this.installer.installStagedPack(stagingDirectory)
      this.clearInstallState(id)
    } catch (error) {
      this.log.warn('市场产物安装失败', { area: this.profile.errorPrefix, id, error })
      this.setInstallState(id, { phase: 'failed', error: this.toFailureReason(error, 'install') })
    } finally {
      if (stagingDirectory) {
        await clearModMarketStaging(stagingDirectory).catch((error: unknown) => {
          // 暂存清理失败不影响安装结果（下次安装会先清目录），只留痕。
          this.log.warn('市场暂存目录清理失败', { artifactId: id, error })
        })
      }
    }
  }

  /**
   * 卸载：两段式卸载的完整动作（停用 + 解除登记 + 清产物）。
   *
   * 市场装来的产物在市场页卸载——它是 1:1 的单产物 pack，「装它的地方」就该是「卸它的地方」；
   * 让用户跑去开发者视图的 mod 注册表页才能删掉自己刚装的技能，是把机制收敛的代价转嫁给用户。
   */
  public async uninstall(artifactId: string): Promise<void> {
    const id = artifactId.trim()
    this.setInstallState(id, { phase: 'uninstalling' })
    try {
      await this.installer.uninstall(this.toModId(id), { clearData: true })
      this.clearInstallState(id)
    } catch (error) {
      this.log.warn('市场产物卸载失败', { area: this.profile.errorPrefix, id, error })
      this.setInstallState(id, { phase: 'failed', error: this.toFailureReason(error, 'uninstall') })
    }
  }

  private normalizedBase(): string {
    const base = this.marketBase().trim()
    if (!base) {
      throw new AppError('UNAVAILABLE', `${this.profile.errorPrefix}-market-unavailable`)
    }
    return base.endsWith('/') ? base : `${base}/`
  }

  private async fetchManifest(): Promise<RemoteMarketEntry[]> {
    const raw = await this.readTextResource(this.profile.manifestFile)
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new AppError('VALIDATION', `${this.profile.errorPrefix}-manifest-invalid`)
    }

    const entries = asRecord(parsed)?.[this.profile.manifestKey]
    if (!isArray(entries)) {
      throw new AppError('VALIDATION', `${this.profile.errorPrefix}-manifest-invalid`)
    }

    return entries.flatMap((item): RemoteMarketEntry[] => {
      const record = asRecord(item)
      const id = readString(record, 'id')?.trim()
      const name = readString(record, 'name')?.trim()
      const file = readString(record, 'file')?.trim()
      if (!record || !id || !name || !file) return []
      return [
        {
          id,
          name,
          description: readString(record, 'description')?.trim() ?? '',
          version: readString(record, 'version')?.trim() || '0.0.0',
          file,
          sha256: readString(record, 'sha256')?.trim(),
        },
      ]
    })
  }

  /** 读市场资源（相对市场根）；`file:`（本地自验产物目录）走 storage 层读取口，其余走 fetch。 */
  private async readTextResource(relativePath: string): Promise<string> {
    const url = new URL(relativePath, this.normalizedBase())
    if (url.protocol === 'file:') {
      const local = await readModMarketLocalResource(url).catch(() => null)
      if (isNull(local)) {
        throw new AppError('VALIDATION', `${this.profile.errorPrefix}-market-unavailable`)
      }
      return local
    }

    const response = await this.fetchImpl(url).catch(() => null)
    if (!response?.ok) {
      throw new AppError('VALIDATION', `${this.profile.errorPrefix}-market-unavailable`)
    }
    return response.text()
  }

  private verifyChecksum(body: string, expected: LooseOptional<string>): void {
    if (!expected) return
    const actual = createHash('sha256').update(body, 'utf8').digest('hex')
    if (actual !== expected.trim().toLowerCase()) {
      throw new AppError('VALIDATION', `${this.profile.errorPrefix}-checksum-mismatch`)
    }
  }

  /** 失败原因码：AppError 的 message 就是设置页要翻译的原因码，其余回落领域通用码。 */
  private toFailureReason(error: unknown, action: 'install' | 'uninstall'): string {
    if (error instanceof AppError) return error.message
    return `${this.profile.errorPrefix}-${action}-failed`
  }

  private setInstallState(id: string, state: MarketInstallState): void {
    this.installStates.set(id, state)
    this.notify()
  }

  private clearInstallState(id: string): void {
    this.installStates.delete(id)
    this.notify()
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (error) {
        this.log.warn('市场监听器异常', { area: this.profile.errorPrefix, error })
      }
    }
  }
}

export { ModMarketAreaProfiles, ModMarketClient }
export type { ModMarketClientDependencies, ModMarketInstallerPort }
