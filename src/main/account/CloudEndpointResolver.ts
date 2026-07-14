import { createPublicKey, verify } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'

import { AppError } from '@velaros/core/error'

export type CloudMarket = 'cn' | 'global'

export interface CloudOrigin {
  readonly id: string
  readonly baseUrl: string
  readonly priority: number
  readonly enabled: boolean
  readonly dataSourceId: string
}

export interface CloudRoutingManifestPayload {
  readonly schemaVersion: 1
  readonly revision: number
  readonly market: CloudMarket
  readonly issuedAt: string
  readonly expiresAt: string
  readonly cloudOrigins: readonly CloudOrigin[]
  readonly websiteBaseUrl?: string
}

export interface SignedCloudRoutingManifest extends CloudRoutingManifestPayload {
  readonly attestation: {
    readonly algorithm: 'ed25519'
    readonly keyId: string
    readonly signature: string
  }
}

export interface CloudEndpointProvider {
  currentBaseUrl(): string
  candidates(): Promise<readonly string[]>
  markHealthy(baseUrl: string): void
  expectedDataSourceId(baseUrl: string): string | undefined
}

export interface CloudEndpointResolverOptions {
  readonly market: CloudMarket
  readonly embeddedBaseUrl: string
  readonly overrideBaseUrl?: string
  readonly manifestUrls: readonly string[]
  readonly routingPublicKeySpki: string
  readonly cachePath: string
  readonly fetchImpl?: typeof fetch
  readonly now?: () => Date
  readonly refreshIntervalMs?: number
}

const ManifestRequestTimeoutMs = 3_000

function sortCanonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortCanonicalValue)
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return Object.fromEntries(
      Object.keys(record)
        .filter((key) => key !== 'attestation' && record[key] !== undefined)
        .sort()
        .map((key) => [key, sortCanonicalValue(record[key])])
    )
  }
  return value
}

export function canonicalizeCloudRoutingManifest(manifest: CloudRoutingManifestPayload): string {
  return JSON.stringify(sortCanonicalValue(manifest))
}

function normalizeBaseUrl(value: string): string {
  const normalized = value.trim().replace(/\/$/u, '')
  let url: URL
  try {
    url = new URL(normalized)
  } catch (error) {
    throw new AppError('SECURITY', 'Cloud 路由包含无效地址。', error)
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new AppError('SECURITY', 'Cloud 路由只允许 HTTPS 或本机测试地址。')
  }
  return normalized
}

function parseManifest(value: unknown): SignedCloudRoutingManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AppError('SECURITY', 'Cloud 路由清单格式无效。')
  }
  const manifest = value as Partial<SignedCloudRoutingManifest>
  if (
    manifest.schemaVersion !== 1 ||
    !Number.isSafeInteger(manifest.revision) ||
    (manifest.market !== 'cn' && manifest.market !== 'global') ||
    typeof manifest.issuedAt !== 'string' ||
    typeof manifest.expiresAt !== 'string' ||
    !Array.isArray(manifest.cloudOrigins) ||
    !manifest.attestation ||
    manifest.attestation.algorithm !== 'ed25519' ||
    typeof manifest.attestation.keyId !== 'string' ||
    typeof manifest.attestation.signature !== 'string'
  ) {
    throw new AppError('SECURITY', 'Cloud 路由清单格式无效。')
  }
  for (const origin of manifest.cloudOrigins) {
    if (
      !origin ||
      typeof origin.id !== 'string' ||
      typeof origin.baseUrl !== 'string' ||
      !Number.isSafeInteger(origin.priority) ||
      typeof origin.enabled !== 'boolean' ||
      typeof origin.dataSourceId !== 'string'
    ) {
      throw new AppError('SECURITY', 'Cloud 路由源站格式无效。')
    }
  }
  return manifest as SignedCloudRoutingManifest
}

export class StaticCloudEndpointProvider implements CloudEndpointProvider {
  readonly #baseUrl: string

  public constructor(baseUrl: string) {
    this.#baseUrl = normalizeBaseUrl(baseUrl)
  }

  public currentBaseUrl(): string {
    return this.#baseUrl
  }

  public async candidates(): Promise<readonly string[]> {
    return [this.#baseUrl]
  }

  public markHealthy(): void {}

  public expectedDataSourceId(): string | undefined {
    return undefined
  }
}

export class CloudEndpointResolver implements CloudEndpointProvider {
  readonly #options: CloudEndpointResolverOptions
  readonly #publicKey: ReturnType<typeof createPublicKey>
  readonly #embeddedBaseUrl: string
  readonly #overrideBaseUrl?: string
  #manifest: SignedCloudRoutingManifest | null = null
  #loadedCache = false
  #lastRefreshAt = 0
  #refreshing: Promise<void> | null = null
  #healthyBaseUrl: string | null = null

  public constructor(options: CloudEndpointResolverOptions) {
    this.#options = options
    this.#embeddedBaseUrl = normalizeBaseUrl(options.embeddedBaseUrl)
    this.#overrideBaseUrl = options.overrideBaseUrl?.trim()
      ? normalizeBaseUrl(options.overrideBaseUrl)
      : undefined
    this.#publicKey = createPublicKey({
      key: Buffer.from(options.routingPublicKeySpki, 'base64'),
      format: 'der',
      type: 'spki',
    })
  }

  public currentBaseUrl(): string {
    if (this.#overrideBaseUrl) return this.#overrideBaseUrl
    return this.#healthyBaseUrl ?? this.#orderedOrigins()[0] ?? this.#embeddedBaseUrl
  }

  public async candidates(): Promise<readonly string[]> {
    if (this.#overrideBaseUrl) return [this.#overrideBaseUrl]
    await this.#loadCacheOnce()
    await this.#refreshIfNeeded()
    const candidates = this.#orderedOrigins()
    const current = this.#healthyBaseUrl
    const ordered = current
      ? [current, ...candidates.filter((candidate) => candidate !== current)]
      : candidates
    return [...new Set([...ordered, this.#embeddedBaseUrl])]
  }

  public markHealthy(baseUrl: string): void {
    this.#healthyBaseUrl = normalizeBaseUrl(baseUrl)
  }

  public expectedDataSourceId(baseUrl: string): string | undefined {
    const normalized = normalizeBaseUrl(baseUrl)
    return this.#manifest?.cloudOrigins.find(
      (origin) => origin.enabled && normalizeBaseUrl(origin.baseUrl) === normalized
    )?.dataSourceId
  }

  async #loadCacheOnce(): Promise<void> {
    if (this.#loadedCache) return
    this.#loadedCache = true
    try {
      const cached = parseManifest(JSON.parse(await readFile(this.#options.cachePath, 'utf8')))
      this.#acceptManifest(cached)
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) {
        Log.tag('cloud-routing').warn('忽略无效的 Cloud 路由缓存', error)
      }
    }
  }

  async #refreshIfNeeded(): Promise<void> {
    const now = (this.#options.now ?? (() => new Date()))().getTime()
    if (now - this.#lastRefreshAt < (this.#options.refreshIntervalMs ?? 15 * 60_000)) return
    if (this.#refreshing) return this.#refreshing
    this.#lastRefreshAt = now
    const operation = this.#refresh().finally(() => {
      if (this.#refreshing === operation) this.#refreshing = null
    })
    this.#refreshing = operation
    return operation
  }

  async #refresh(): Promise<void> {
    const fetchImpl = this.#options.fetchImpl ?? fetch
    for (const url of this.#options.manifestUrls) {
      try {
        const response = await fetchImpl(url, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(ManifestRequestTimeoutMs),
        })
        if (!response.ok) continue
        const manifest = parseManifest(await response.json())
        this.#acceptManifest(manifest)
        const temporaryPath = `${this.#options.cachePath}.${process.pid}.tmp`
        await writeFile(temporaryPath, `${JSON.stringify(manifest)}\n`, { mode: 0o600 })
        await rename(temporaryPath, this.#options.cachePath)
        return
      } catch (error) {
        Log.tag('cloud-routing').warn('Cloud 路由发布点暂时不可用', { url, error })
      }
    }
  }

  #acceptManifest(manifest: SignedCloudRoutingManifest): void {
    const now = (this.#options.now ?? (() => new Date()))().getTime()
    if (
      manifest.market !== this.#options.market ||
      Date.parse(manifest.issuedAt) > now + 5 * 60_000 ||
      Date.parse(manifest.expiresAt) <= now ||
      (this.#manifest && manifest.revision < this.#manifest.revision)
    ) {
      throw new AppError('SECURITY', 'Cloud 路由清单市场、时间或版本无效。')
    }
    const { attestation: _attestation, ...payload } = manifest
    const signature = Buffer.from(manifest.attestation.signature, 'base64url')
    if (
      signature.byteLength !== 64 ||
      !verify(
        null,
        Buffer.from(canonicalizeCloudRoutingManifest(payload), 'utf8'),
        this.#publicKey,
        signature
      )
    ) {
      throw new AppError('SECURITY', 'Cloud 路由清单签名无效。')
    }
    if (manifest.cloudOrigins.filter((origin) => origin.enabled).length === 0) {
      throw new AppError('SECURITY', 'Cloud 路由清单没有可用源站。')
    }
    if (
      new Set(
        manifest.cloudOrigins
          .filter((origin) => origin.enabled)
          .map((origin) => origin.dataSourceId)
      ).size !== 1
    ) {
      throw new AppError('SECURITY', '同一市场的 Cloud 源站必须属于同一账户数据源。')
    }
    for (const origin of manifest.cloudOrigins) normalizeBaseUrl(origin.baseUrl)
    this.#manifest = manifest
    if (
      this.#healthyBaseUrl &&
      !manifest.cloudOrigins.some(
        (origin) => origin.enabled && normalizeBaseUrl(origin.baseUrl) === this.#healthyBaseUrl
      )
    ) {
      this.#healthyBaseUrl = null
    }
  }

  #orderedOrigins(): string[] {
    if (!this.#manifest) return []
    return this.#manifest.cloudOrigins
      .filter((origin) => origin.enabled)
      .sort((left, right) => right.priority - left.priority || left.id.localeCompare(right.id))
      .map((origin) => normalizeBaseUrl(origin.baseUrl))
  }
}
