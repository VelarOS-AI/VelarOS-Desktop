import { createPublicKey, verify } from 'node:crypto'

import { isArray, isBoolean, isEmpty, isPlainObject, isString, isUndefined } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { logRuntime } from '@velaros-ai/core/logger'

import {
  resolveVelarOSWebsiteOrigin,
  type VelarOSWebsiteMarket,
} from '@shared/VelarOSOfficialWebsite'

export type CloudMarket = 'cn' | 'global'

interface CloudOrigin {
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
  currentWebsiteOrigin(fallback: string, market?: VelarOSWebsiteMarket): string
  candidates(): Promise<readonly string[]>
  markHealthy(baseUrl: string): void
  expectedDataSourceId(baseUrl: string): string | undefined
}

export interface CloudRoutingManifestStore {
  load(): Promise<unknown>
  save(manifest: unknown): Promise<void>
}

interface CloudEndpointResolverOptions {
  readonly market: CloudMarket
  readonly embeddedBaseUrl: string
  readonly overrideBaseUrl?: string
  readonly manifestUrls: readonly string[]
  readonly routingPublicKeySpki: string
  readonly minimumRevision: number
  readonly manifestStore: CloudRoutingManifestStore
  readonly fetchImpl?: typeof fetch
  readonly now?: () => Date
  readonly refreshIntervalMs?: number
}

const ManifestRequestTimeoutMs = 3_000
const log = logRuntime.tag('cloud-routing')

function sortCanonicalValue(value: unknown): unknown {
  if (isArray(value)) return value.map(sortCanonicalValue)
  if (isPlainObject(value))
    return Object.fromEntries(
      Object.keys(value)
        .filter((key) => key !== 'attestation' && !isUndefined(value[key]))
        .sort()
        .map((key) => [key, sortCanonicalValue(value[key])])
    )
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
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname.replace(/\/$/u, '') !== '/api'
  ) {
    throw new AppError('SECURITY', 'Cloud 路由只允许 HTTPS 或本机测试地址。')
  }
  return normalized
}

function normalizeWebsiteOrigin(value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch (error) {
    throw new AppError('SECURITY', 'Cloud 路由包含无效官网地址。', error)
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (!isEmpty(url.pathname) && url.pathname !== '/')
  ) {
    throw new AppError('SECURITY', 'Cloud 路由包含无效官网地址。')
  }
  return url.origin
}

/** 清单顶层结构守卫（源站条目由 isCloudOriginShape 逐条校验，与类型同居单源）。 */
function isSignedCloudRoutingManifestShape(value: unknown): value is SignedCloudRoutingManifest {
  if (!isPlainObject(value)) return false
  return (
    value.schemaVersion === 1 &&
    Number.isSafeInteger(value.revision) &&
    (value.market === 'cn' || value.market === 'global') &&
    isString(value.issuedAt) &&
    isString(value.expiresAt) &&
    isArray(value.cloudOrigins) &&
    isPlainObject(value.attestation) &&
    value.attestation.algorithm === 'ed25519' &&
    isString(value.attestation.keyId) &&
    isString(value.attestation.signature)
  )
}

function isCloudOriginShape(origin: unknown): origin is CloudOrigin {
  return (
    isPlainObject(origin) &&
    isString(origin.id) &&
    isString(origin.baseUrl) &&
    Number.isSafeInteger(origin.priority) &&
    isBoolean(origin.enabled) &&
    isString(origin.dataSourceId)
  )
}

function parseManifest(value: unknown): SignedCloudRoutingManifest {
  if (!isSignedCloudRoutingManifestShape(value)) {
    throw new AppError('SECURITY', 'Cloud 路由清单格式无效。')
  }
  for (const origin of value.cloudOrigins) {
    if (!isCloudOriginShape(origin)) {
      throw new AppError('SECURITY', 'Cloud 路由源站格式无效。')
    }
  }
  return value
}

export class StaticCloudEndpointProvider implements CloudEndpointProvider {
  readonly #baseUrl: string

  public constructor(baseUrl: string) {
    this.#baseUrl = normalizeBaseUrl(baseUrl)
  }

  public currentBaseUrl(): string {
    return this.#baseUrl
  }

  public currentWebsiteOrigin(fallback: string, market?: VelarOSWebsiteMarket): string {
    const normalizedFallback = normalizeWebsiteOrigin(fallback)
    return market
      ? resolveVelarOSWebsiteOrigin({ market, configuredOrigin: normalizedFallback })
      : normalizedFallback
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
  #manifest: Nullable<SignedCloudRoutingManifest> = null
  #loadedCache = false
  #lastRefreshAt = 0
  #refreshing: Nullable<Promise<void>> = null
  #healthyBaseUrl: Nullable<string> = null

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

  public currentWebsiteOrigin(
    fallback: string,
    market: VelarOSWebsiteMarket = this.#options.market
  ): string {
    const routedOrigin =
      market === this.#options.market && this.#manifest?.websiteBaseUrl
        ? normalizeWebsiteOrigin(this.#manifest.websiteBaseUrl)
        : undefined
    return resolveVelarOSWebsiteOrigin({
      market,
      configuredOrigin: normalizeWebsiteOrigin(fallback),
      ...(routedOrigin ? { routedOrigin } : {}),
    })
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
      const cached = parseManifest(await this.#options.manifestStore.load())
      this.#acceptManifest(cached)
    } catch (error) {
      if (!(isPlainObject(error) && error.code === 'ENOENT')) {
        log.warn('忽略无效的 Cloud 路由缓存', error)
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
        await this.#options.manifestStore.save(manifest)
        return
      } catch (error) {
        log.warn('Cloud 路由发布点暂时不可用', { url, error })
      }
    }
  }

  #acceptManifest(manifest: SignedCloudRoutingManifest): void {
    const now = (this.#options.now ?? (() => new Date()))().getTime()
    if (
      manifest.market !== this.#options.market ||
      manifest.revision < this.#options.minimumRevision ||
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
    if (isEmpty(manifest.cloudOrigins.filter((origin) => origin.enabled))) {
      throw new AppError('SECURITY', 'Cloud 路由清单没有可用源站。')
    }
    if (
      new Set(manifest.cloudOrigins.map((origin) => origin.id)).size !==
      manifest.cloudOrigins.length
    ) {
      throw new AppError('SECURITY', 'Cloud 路由清单包含重复源站。')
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
    if (manifest.websiteBaseUrl) normalizeWebsiteOrigin(manifest.websiteBaseUrl)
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
