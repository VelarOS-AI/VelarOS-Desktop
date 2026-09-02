import { createHash } from 'node:crypto'

import { isArray, isEmpty, isNull, Log, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { asRecord, readString } from '@velaros-ai/core/utils/unknownJsonRecord'

import type {
  SystemModArchiveScanReport,
  SystemOfficialModMarketCatalog,
  SystemOfficialModMarketEntry,
} from '@velaros/ipc'

import {
  readOfficialModMarketLocalBytes,
  saveOfficialModMarketArchive,
} from '../storage/kernel/OfficialModMarketCache'

const DefaultMarketBase =
  'https://github.com/VelarOS-AI/VelarOS-Releases/releases/download/official-mods-v1'
const ManifestFileName = 'mods-manifest.json'
const SafeMarketArchiveName = /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.velarmod$/u
const Sha256Pattern = /^[a-f0-9]{64}$/u
const MaxMarketDownloadBytes = 64 * 1024 * 1024

interface RemoteOfficialModEntry {
  id: string
  name: string
  description: string
  version: string
  file: string
  sha256: string
}

interface OfficialModMarketInstallerPort {
  listPacks(): Promise<{ packs: readonly { id: string; version: string }[] }>
  scanArchive(path: string): Promise<SystemModArchiveScanReport>
}

interface OfficialModMarketClientDependencies {
  installer: OfficialModMarketInstallerPort
  marketModIds: ReadonlySet<string>
  cacheRoot: () => string
  marketBase?: () => string
  fetchImpl?: typeof fetch
  now?: () => number
}

export class OfficialModMarketClient {
  private readonly installer: OfficialModMarketInstallerPort
  private readonly marketModIds: ReadonlySet<string>
  private readonly cacheRoot: () => string
  private readonly marketBase: () => string
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number

  public constructor(dependencies: OfficialModMarketClientDependencies) {
    this.installer = dependencies.installer
    this.marketModIds = dependencies.marketModIds
    this.cacheRoot = dependencies.cacheRoot
    this.marketBase =
      dependencies.marketBase ??
      (() => process.env.VELAROS_MOD_MARKET_BASE?.trim() || DefaultMarketBase)
    this.fetchImpl = dependencies.fetchImpl ?? fetch
    this.now = dependencies.now ?? Date.now
  }

  public async listCatalog(): Promise<SystemOfficialModMarketCatalog> {
    const remote = await this.fetchManifest().catch((error: unknown) => {
      Log.tag('official-mod-market').warn('读取官方 Mod 市场清单失败', error)
      return null
    })
    if (!remote) return { generatedAt: this.now(), available: false, entries: [] }
    const installed = new Map(
      (await this.installer.listPacks()).packs.map((pack) => [pack.id, pack.version])
    )
    return {
      generatedAt: this.now(),
      available: true,
      entries: remote.map((entry): SystemOfficialModMarketEntry => {
        const installedVersion = toNullable(installed.get(entry.id))
        return {
          id: entry.id,
          displayName: entry.name,
          description: entry.description,
          version: entry.version,
          installedVersion,
          installState: isNull(installedVersion)
            ? 'not-installed'
            : installedVersion === entry.version
              ? 'installed'
              : 'update-available',
        }
      }),
    }
  }

  public async downloadAndScan(id: string): Promise<SystemModArchiveScanReport> {
    const entry = (await this.fetchManifest()).find((candidate) => candidate.id === id)
    if (!entry) throw new AppError('VALIDATION', `Mod 市场中不存在「${id}」。`)
    const bytes = await this.readBytes(entry.file)
    const digest = createHash('sha256').update(bytes).digest('hex')
    if (digest !== entry.sha256) {
      throw new AppError('SECURITY', `Mod「${id}」下载校验失败。`)
    }
    const archivePath = await saveOfficialModMarketArchive(this.cacheRoot(), id, bytes)
    const report = await this.installer.scanArchive(archivePath)
    if (report.mod.id !== entry.id || report.mod.version !== entry.version) {
      throw new AppError('SECURITY', `Mod「${id}」的市场清单与下载产物身份不一致。`)
    }
    if (report.trust.kind !== 'marketplace-signed') {
      throw new AppError('SECURITY', `Mod「${id}」不是经过签名校验的市场产物。`)
    }
    return report
  }

  private async fetchManifest(): Promise<RemoteOfficialModEntry[]> {
    const raw = await this.readBytes(ManifestFileName)
    let parsed: unknown
    try {
      parsed = JSON.parse(Buffer.from(raw).toString('utf8'))
    } catch {
      throw new AppError('VALIDATION', 'Mod 市场清单格式无效。')
    }
    const entries = asRecord(parsed)?.mods
    if (!isArray(entries)) throw new AppError('VALIDATION', 'Mod 市场清单格式无效。')

    const result = entries.flatMap((value): RemoteOfficialModEntry[] => {
      const record = asRecord(value)
      const id = readString(record, 'id')?.trim()
      const name = readString(record, 'name')?.trim()
      const version = readString(record, 'version')?.trim()
      const file = readString(record, 'file')?.trim()
      const sha256 = readString(record, 'sha256')?.trim().toLowerCase()
      if (
        !id ||
        !name ||
        !version ||
        !file ||
        !sha256 ||
        !this.marketModIds.has(id) ||
        !SafeMarketArchiveName.test(file) ||
        file.includes('..') ||
        !Sha256Pattern.test(sha256)
      ) {
        return []
      }
      return [
        {
          id,
          name,
          description: readString(record, 'description')?.trim() ?? '',
          version,
          file,
          sha256,
        },
      ]
    })
    const ids = new Set(result.map((entry) => entry.id))
    if (ids.size !== result.length) {
      throw new AppError('VALIDATION', 'Mod 市场清单包含重复的官方条目。')
    }
    const missing = [...this.marketModIds].filter((id) => !ids.has(id))
    if (!isEmpty(missing)) {
      throw new AppError('VALIDATION', `Mod 市场清单缺少官方条目：${missing.join(', ')}`)
    }
    return result
  }

  private normalizedBase(): string {
    const base = this.marketBase().trim()
    if (!base) throw new AppError('UNAVAILABLE', 'Mod 市场当前不可用。')
    return base.endsWith('/') ? base : `${base}/`
  }

  private async readBytes(relativePath: string): Promise<Uint8Array> {
    const url = new URL(relativePath, this.normalizedBase())
    if (url.protocol === 'file:') return readOfficialModMarketLocalBytes(url)
    const response = await this.fetchImpl(url).catch((error: unknown) => {
      Log.tag('official-mod-market').warn('下载官方 Mod 市场资源失败', error)
      return null
    })
    if (!response?.ok) throw new AppError('UNAVAILABLE', 'Mod 市场当前不可用。')
    const declaredBytes = Number(response.headers.get('content-length'))
    if (Number.isFinite(declaredBytes) && declaredBytes > MaxMarketDownloadBytes) {
      throw new AppError('VALIDATION', 'Mod 市场下载产物超过大小限制。')
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > MaxMarketDownloadBytes) {
      throw new AppError('VALIDATION', 'Mod 市场下载产物超过大小限制。')
    }
    return bytes
  }
}
