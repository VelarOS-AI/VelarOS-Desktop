import { createPublicKey, verify } from 'node:crypto'

import { isEmpty, isPresent, readErrnoCode } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { logRuntime } from '@velaros-ai/velaros/core/logger'
import { fetchWithTimeout } from '@velaros-ai/velaros/core/utils/fetchWithTimeout'

import {
  resolveVelarOSWebsiteOrigin,
  type VelarOSWebsiteMarket,
} from '@shared/VelarOSOfficialWebsite'

import {
  canonicalizeCloudRoutingManifest,
  normalizeBaseUrl,
  normalizeWebsiteOrigin,
  parseManifest,
} from '../../domain/rules/AccountRouting'
import type { CloudMarket, SignedCloudRoutingManifest } from '../../domain/types/AccountTypes'
import type { CloudRoutingManifestStoreApi } from '../state/CloudRoutingManifestStore'

const ManifestRequestTimeoutMs = 3_000
const log = logRuntime.tag('cloud-routing')

interface CloudEndpointResolverOptions {
  readonly market: CloudMarket
  readonly embeddedBaseUrl: string
  readonly overrideBaseUrl?: string
  readonly manifestUrls: readonly string[]
  readonly routingPublicKeySpki: string
  readonly minimumRevision: number
  readonly manifestStore: CloudRoutingManifestStoreApi
  readonly fetchImpl?: typeof fetch
  readonly now?: () => Date
  readonly refreshIntervalMs?: number
}

/** 维护当前市场的已验签路由、并发缓存读取和网络刷新。 */
export interface CloudEndpointResolverApi {
  currentBaseUrl(): string
  currentWebsiteOrigin(fallback: string, market?: VelarOSWebsiteMarket): string
  candidates(): Promise<readonly string[]>
  markHealthy(baseUrl: string): void
  expectedDataSourceId(baseUrl: string): string | undefined
}

class CloudEndpointResolver implements CloudEndpointResolverApi {
  readonly #options: CloudEndpointResolverOptions
  readonly #publicKey: ReturnType<typeof createPublicKey>
  readonly #embeddedBaseUrl: string
  readonly #overrideBaseUrl?: string
  #manifest: Nullable<SignedCloudRoutingManifest> = null
  #cacheLoad?: Promise<void>
  #lastRefreshAt: Nullable<number> = null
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
      routedOrigin,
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
    const normalized = normalizeBaseUrl(baseUrl)
    const admitted = this.#overrideBaseUrl
      ? normalized === this.#overrideBaseUrl
      : normalized === this.#embeddedBaseUrl || this.#orderedOrigins().includes(normalized)
    if (admitted) this.#healthyBaseUrl = normalized
  }

  public expectedDataSourceId(baseUrl: string): string | undefined {
    const normalized = normalizeBaseUrl(baseUrl)
    return this.#manifest?.cloudOrigins.find(
      (origin) => origin.enabled && normalizeBaseUrl(origin.baseUrl) === normalized
    )?.dataSourceId
  }

  #loadCacheOnce(): Promise<void> {
    this.#cacheLoad ??= this.#loadCache()
    return this.#cacheLoad
  }

  async #loadCache(): Promise<void> {
    try {
      const cached = parseManifest(await this.#options.manifestStore.load())
      this.#acceptManifest(cached)
    } catch (error) {
      if (readErrnoCode(error) !== 'ENOENT') {
        log.warn('忽略无效的 Cloud 路由缓存', error)
      }
    }
  }

  async #refreshIfNeeded(): Promise<void> {
    if (this.#refreshing) return this.#refreshing
    const now = (this.#options.now ?? (() => new Date()))().getTime()
    if (
      isPresent(this.#lastRefreshAt) &&
      now - this.#lastRefreshAt < (this.#options.refreshIntervalMs ?? 15 * 60_000)
    )
      return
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
        const manifest = await fetchWithTimeout(
          url,
          {
            headers: { Accept: 'application/json' },
          },
          async (response) => {
            if (!response.ok) {
              await response.body?.cancel()
              return null
            }
            return parseManifest(await response.json())
          },
          {
            fetch: fetchImpl,
            timeoutMs: ManifestRequestTimeoutMs,
          }
        )
        if (!manifest) continue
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
    const issuedAt = Date.parse(manifest.issuedAt)
    const expiresAt = Date.parse(manifest.expiresAt)
    if (
      manifest.market !== this.#options.market ||
      manifest.revision < this.#options.minimumRevision ||
      !Number.isFinite(issuedAt) ||
      !Number.isFinite(expiresAt) ||
      issuedAt > now + 5 * 60_000 ||
      expiresAt <= now ||
      expiresAt < issuedAt ||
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

/** 组合根创建一份路由解析器并向账号请求注入其公开面。 */
export function createCloudEndpointResolver(
  options: CloudEndpointResolverOptions
): CloudEndpointResolverApi {
  return new CloudEndpointResolver(options)
}
