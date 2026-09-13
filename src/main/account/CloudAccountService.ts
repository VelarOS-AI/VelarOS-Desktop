import { createHash } from 'node:crypto'
import os from 'node:os'

import { isString, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import type { ModelPricingCatalog } from '@velaros-ai/model/contracts'

import {
  type CloudAccountPageTarget,
  type CloudAccountRewardsSnapshot,
  type CloudAccountRuntimeResponse,
  type CloudAccountSnapshot,
  type CloudFeedbackSubmission,
  type CloudGoogleDesktopSession,
  type CloudGoogleDesktopStart,
  type CloudManagedModelProviderId,
  type CloudPasswordSession,
  type CloudSoftwareFeatureAccessSnapshot,
  type CloudVelarManagedModelConfig,
  type CloudWebsitePageTarget,
} from '@velaros/ipc'

import { desktopProductAnalyticsMetrics } from '../analytics/DesktopProductAnalyticsMetrics'
import {
  sanitizeFeedbackEvidencePackage,
  sanitizeFeedbackSensitiveText,
} from '../feedback/FeedbackEvidencePackage'
import type { HttpClient, JsonRequestOptions } from '../storage/core/HttpClient'
import type {
  CurrentSoftwareReleaseCatalog,
  ResolvedSoftwareReleaseCatalog,
} from '../updates/ReleaseSource'

import { type CloudEndpointProvider, StaticCloudEndpointProvider } from './CloudEndpointResolver'
import {
  acceptOnlineAccountRuntime,
  type CloudOfflineRuntimeCache,
  resolveOfflineAccountSnapshot,
} from './CloudOfflineRuntime'
import type { CloudSessionAccess } from './CloudSessionAccess'
import { cloudSessionAccess } from './CloudSessionAccess'
import { accountMarketToWebsiteMarket } from '@shared/VelarOSOfficialWebsite'

const RefreshBeforeExpiryMs = 60_000
const GoogleSignInWaitMaxMs = 3 * 60_000
const PublicModelCostCatalogCacheMs = 15 * 60_000
const DesktopDeviceIdHeader = 'X-VelarOS-Device-Id'
const ProductAnalyticsUploadIntervalMs = 24 * 60 * 60_000
const MaximumProductAnalyticsSampleSeconds = 1_800
const FirstProductAnalyticsReportSeconds = 1_800

function isTrustedReleaseRedirect(value: string): boolean {
  try {
    const url = new URL(value)
    const host = url.hostname.toLowerCase()
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      (!url.port || url.port === '443') &&
      (host === 'github.com' ||
        host.endsWith('.github.com') ||
        host === 'githubusercontent.com' ||
        host.endsWith('.githubusercontent.com'))
    )
  } catch {
    // arch-guard:silent-catch-ok URL 解析失败即非可信 GitHub 源，按 false 拒绝是判定本身
    return false
  }
}

const DevicePlatformLabels: Readonly<Record<string, string>> = {
  darwin: 'macOS',
  win32: 'Windows',
  linux: 'Linux',
}

/** 登录时上报的设备元数据，用于官网设备管理与会话安全。 */
function describeThisDevice(): { deviceName?: string; devicePlatform: string } {
  const platform = DevicePlatformLabels[process.platform] ?? process.platform
  try {
    const hostname = os
      .hostname()
      .replace(/\.(local|lan|home)$/iu, '')
      .trim()
    return hostname
      ? { deviceName: hostname.slice(0, 120), devicePlatform: platform }
      : { devicePlatform: platform }
  } catch {
    // arch-guard:silent-catch-ok 设备名只是展示用元数据，读取失败不能影响登录。
    return { devicePlatform: platform }
  }
}

interface CloudAccountSessionStore {
  getDeviceId(): Promise<string>
  load(): Promise<Nullable<CloudPasswordSession>>
  save(session: CloudPasswordSession): Promise<void>
  saveIfCurrent?(session: CloudPasswordSession, expectedRefreshToken: string): Promise<boolean>
  /** false 表示该账号仍被同机其他 VelarOS 产品使用，不应注销服务端共享会话。 */
  clear(): Promise<void | boolean>
  loadOfflineRuntime?(): Promise<Nullable<CloudOfflineRuntimeCache>>
  saveOfflineRuntime?(runtime: CloudOfflineRuntimeCache): Promise<void>
  consumeOfflineActiveSeconds?(seconds: number): Promise<void>
  loadProductAnalyticsLastAttemptAt?(): Promise<Nullable<number>>
  saveProductAnalyticsLastAttemptAt?(timestamp: number): Promise<void>
}

interface CloudAccountSessionLease {
  readonly session: CloudPasswordSession
  readonly revision: number
}

interface RevisionBoundRequest<T> {
  readonly revision: number
  readonly promise: Promise<T>
}

interface AuthorizedJsonOptions<T> {
  readonly method?: 'GET' | 'POST' | 'PATCH'
  readonly headers?: Record<string, string>
  readonly body?: unknown
  readonly onSuccess?: (value: T) => void
}

interface DesktopProductAnalyticsMetadata {
  readonly appVersion: string
  readonly platform: 'darwin' | 'win32' | 'linux' | 'other'
  readonly arch: string
}

function isSessionAuthenticationError(error: unknown): error is AppError {
  return (
    error instanceof AppError &&
    (error.code === 'AUTH' || error.code === 'SESSION_REPLACED' || error.code === 'DEVICE_REVOKED')
  )
}

type CloudAccountHttpClient = Pick<HttpClient, 'postJson' | 'requestJson'>
type CloudAccountSessionInvalidatedReason = 'session-replaced' | 'device-revoked'
type CloudAccountSessionInvalidatedEvent = {
  readonly reason: CloudAccountSessionInvalidatedReason
}
type CloudAccountSessionInvalidatedListener = (event: CloudAccountSessionInvalidatedEvent) => void

const WebsitePagePaths: Readonly<Record<CloudWebsitePageTarget, string>> = {
  register: '/register',
  'privacy-product-improvement': '/privacy#product-improvement-data',
}

export class CloudAccountService {
  readonly #endpoints: CloudEndpointProvider
  readonly #websiteOrigin: string
  readonly #http: CloudAccountHttpClient
  readonly #tokens: CloudAccountSessionStore
  readonly #openExternal: (url: string) => Promise<void>
  readonly #fetch: typeof fetch
  readonly #onFeatureAccess: (features: Nullable<CloudSoftwareFeatureAccessSnapshot>) => void
  readonly #sessionAccess: CloudSessionAccess
  readonly #isActivelyUsed: () => boolean
  readonly #isProductAnalyticsEnabled: () => boolean
  readonly #isProductAnalyticsReady: () => boolean
  readonly #onProductAnalyticsNoticeRequired: () => void
  readonly #onAccountSnapshot: (snapshot: Nullable<CloudAccountSnapshot>) => void
  readonly #productAnalytics: DesktopProductAnalyticsMetadata
  #session: Nullable<CloudPasswordSession> = null
  #sessionRevision = 0
  #sessionMutationTail: Promise<void> = Promise.resolve()
  #storedSessionLoad: Nullable<RevisionBoundRequest<Nullable<CloudPasswordSession>>> = null
  #snapshotRequest: Nullable<RevisionBoundRequest<CloudAccountSnapshot>> = null
  #forbiddenSnapshotRefresh: Nullable<Promise<void>> = null
  #sessionRefresh: Nullable<Promise<CloudPasswordSession>> = null
  #storedSessionLoadAllowed = true
  #googleSignIn: Nullable<Promise<CloudAccountSnapshot>> = null
  #publicModelCostCatalogCache: Nullable<{
    catalog: ModelPricingCatalog
    expiresAt: number
  }> = null
  #pendingSessionInvalidation: Nullable<CloudAccountSessionInvalidatedReason> = null
  #accountMarket: CloudAccountSnapshot['account']['market']
  readonly #sessionInvalidatedListeners = new Set<CloudAccountSessionInvalidatedListener>()
  readonly #productAnalyticsSessionId = crypto.randomUUID()
  #lastActiveSampleAt = Date.now()
  #lastProductAnalyticsAttemptAt: Nullable<number> = null
  #productAnalyticsRateLimitLoaded = false
  #productAnalyticsOperationTail: Promise<void> = Promise.resolve()
  #pendingProductActiveSeconds = 0
  #lastActivityWarningAt = 0

  constructor(
    endpoint: string | CloudEndpointProvider,
    websiteOrigin: string,
    http: CloudAccountHttpClient,
    tokens: CloudAccountSessionStore,
    openExternal: (url: string) => Promise<void>,
    fetchImpl: typeof fetch = fetch,
    onFeatureAccess: (features: Nullable<CloudSoftwareFeatureAccessSnapshot>) => void = () =>
      undefined,
    sessionAccess: CloudSessionAccess = cloudSessionAccess,
    isActivelyUsed: () => boolean = () => true,
    onAccountSnapshot: (snapshot: Nullable<CloudAccountSnapshot>) => void = () => undefined,
    productAnalytics: DesktopProductAnalyticsMetadata = {
      appVersion: 'development',
      platform:
        process.platform === 'darwin' ||
        process.platform === 'win32' ||
        process.platform === 'linux'
          ? process.platform
          : 'other',
      arch: process.arch,
    },
    isProductAnalyticsEnabled: () => boolean = () => true,
    isProductAnalyticsReady: () => boolean = () => true,
    onProductAnalyticsNoticeRequired: () => void = () => undefined
  ) {
    this.#endpoints = isString(endpoint) ? new StaticCloudEndpointProvider(endpoint) : endpoint
    this.#websiteOrigin = this.#normalizeWebsiteOrigin(websiteOrigin)
    this.#http = http
    this.#tokens = tokens
    this.#openExternal = openExternal
    this.#fetch = fetchImpl
    this.#onFeatureAccess = onFeatureAccess
    this.#sessionAccess = sessionAccess
    this.#isActivelyUsed = isActivelyUsed
    this.#onAccountSnapshot = onAccountSnapshot
    this.#productAnalytics = productAnalytics
    this.#isProductAnalyticsEnabled = isProductAnalyticsEnabled
    this.#isProductAnalyticsReady = isProductAnalyticsReady
    this.#onProductAnalyticsNoticeRequired = onProductAnalyticsNoticeRequired
  }

  public async signIn(email: string, password: string): Promise<CloudAccountSnapshot> {
    this.#requireConfigured()
    const deviceId = await this.#tokens.getDeviceId()
    const session = await this.#postJsonAcrossEndpoints<CloudPasswordSession>(
      '/v1/auth/password/session',
      {
        headers: { [DesktopDeviceIdHeader]: deviceId },
        body: {
          email,
          password,
          ...describeThisDevice(),
        },
        errorContext: 'VelarOS 登录',
      }
    )
    await this.#storeNewSession(session)
    return this.getSnapshot()
  }

  /** 启动窗口前确认应用私有凭据目录可读写。 */
  public async ensureCredentialStorageAccess(): Promise<void> {
    await this.#tokens.getDeviceId()
  }

  public async signOut(): Promise<void> {
    const session = this.#session
    let deviceId: Nullable<string> = null
    if (session) {
      try {
        deviceId = await this.#tokens.getDeviceId()
      } catch (error) {
        Log.tag('cloud-account').warn('读取设备身份失败，继续清除本机登录状态', error)
      }
    }
    this.#sessionRevision += 1
    this.#pendingSessionInvalidation = null
    this.#session = null
    this.#storedSessionLoadAllowed = false
    this.#sessionAccess.setAuthenticated(false)
    await this.#sessionAccess.waitForTransition()
    this.#onFeatureAccess(null)
    this.#onAccountSnapshot(null)
    const releaseSharedSession = await this.#mutateStoredSession(() => this.#tokens.clear())
    if (session && deviceId && releaseSharedSession !== false)
      await this.#releaseOfflineSeat(session, deviceId)
  }

  public signInWithGoogle(): Promise<CloudAccountSnapshot> {
    if (this.#googleSignIn) return this.#googleSignIn
    const operation = this.#performGoogleSignIn().finally(() => {
      this.#googleSignIn = null
    })
    this.#googleSignIn = operation
    return operation
  }

  public subscribeSessionInvalidated(listener: CloudAccountSessionInvalidatedListener): () => void {
    this.#sessionInvalidatedListeners.add(listener)
    return () => this.#sessionInvalidatedListeners.delete(listener)
  }

  public getSnapshot(): Promise<CloudAccountSnapshot> {
    const revision = this.#sessionRevision
    if (this.#snapshotRequest?.revision === revision) return this.#snapshotRequest.promise

    const operation = this.#loadSnapshot(revision)
    const shared = operation.finally(() => {
      if (this.#snapshotRequest?.promise === shared) this.#snapshotRequest = null
    })
    this.#snapshotRequest = { revision, promise: shared }
    return shared
  }

  public getRewards(): Promise<CloudAccountRewardsSnapshot> {
    return this.#authorizedJson<CloudAccountRewardsSnapshot>('/v1/account/rewards')
  }

  async #loadSnapshot(revision: number): Promise<CloudAccountSnapshot> {
    this.#assertCurrentSessionRevision(revision)
    if (!this.#tokens.loadOfflineRuntime || !this.#tokens.saveOfflineRuntime)
      return this.#authorizedJson<CloudAccountSnapshot>('/v1/account/usage', {
        onSuccess: (snapshot) => this.#applySnapshot(snapshot, revision),
      })

    await this.flushProductAnalytics()
    this.#assertCurrentSessionRevision(revision)
    const deviceId = await this.#tokens.getDeviceId()
    this.#assertCurrentSessionRevision(revision)
    try {
      const online = await this.#authorizedJsonWithEndpoint<CloudAccountRuntimeResponse>(
        '/v1/account/runtime',
        { headers: { [DesktopDeviceIdHeader]: deviceId } }
      )
      this.#assertCurrentSessionRevision(revision)
      const previous = await this.#tokens.loadOfflineRuntime()
      this.#assertCurrentSessionRevision(revision)
      const cache = acceptOnlineAccountRuntime(
        online.value,
        online.baseUrl,
        previous,
        new Date(),
        this.#endpoints.expectedDataSourceId(online.baseUrl),
        this.#session?.sessionFamilyId,
        deviceId
      )
      // 离线授权与登录凭据共享提交顺序；退出/切账号的 clear 必须排在旧写入之后。
      await this.#mutateStoredSession(async () => {
        this.#assertCurrentSessionRevision(revision)
        await this.#tokens.saveOfflineRuntime?.(cache)
        this.#assertCurrentSessionRevision(revision)
      })
      const snapshot: CloudAccountSnapshot = {
        ...online.value.snapshot,
        runtime: { connection: 'online', endpoint: online.baseUrl },
      }
      this.#applySnapshot(snapshot, revision)
      return snapshot
    } catch (error) {
      // 旧请求的失败同样不能锁住新账号，也不能从旧缓存重新开启已经退出的会话。
      this.#assertCurrentSessionRevision(revision)
      if (!this.#isOfflineFallbackError(error)) {
        if (error instanceof AppError && error.code === 'SECURITY') this.#suspendCloudAccess()
        throw error
      }
      const cache = await this.#tokens.loadOfflineRuntime()
      this.#assertCurrentSessionRevision(revision)
      if (!cache) {
        this.#suspendCloudAccess()
        throw error
      }
      let snapshot: CloudAccountSnapshot
      try {
        snapshot = resolveOfflineAccountSnapshot(cache, deviceId)
      } catch (offlineError) {
        this.#suspendCloudAccess()
        throw offlineError
      }
      this.#applySnapshot(snapshot, revision)
      return snapshot
    }
  }

  /** 公开模型价格只用于本地估算用户所选服务商的成本，不代表 Velar 计费能力。 */
  public async getPublicModelCostCatalog(): Promise<ModelPricingCatalog> {
    this.#requireConfigured()
    if (
      this.#publicModelCostCatalogCache &&
      this.#publicModelCostCatalogCache.expiresAt > Date.now()
    )
      return this.#publicModelCostCatalogCache.catalog

    try {
      const { value: catalog } = await this.#requestJsonAcrossEndpoints<ModelPricingCatalog>(
        '/v1/model-pricing',
        { method: 'GET', errorContext: '公开模型成本目录' }
      )
      const serverExpiry = Date.parse(catalog.expiresAt)
      this.#publicModelCostCatalogCache = {
        catalog,
        expiresAt: Math.min(
          Number.isFinite(serverExpiry) ? serverExpiry : Number.POSITIVE_INFINITY,
          Date.now() + PublicModelCostCatalogCacheMs
        ),
      }
      return catalog
    } catch (error) {
      if (this.#publicModelCostCatalogCache) return this.#publicModelCostCatalogCache.catalog
      throw error
    }
  }

  public async updateManagedModelSelection(model: string): Promise<CloudVelarManagedModelConfig> {
    return this.#authorizedJson<CloudVelarManagedModelConfig>('/v1/model/config', {
      method: 'PATCH',
      body: { model },
    })
  }

  public async submitFeedback(input: CloudFeedbackSubmission): Promise<{ id: string }> {
    const lease = await this.#requireSession()
    const message = sanitizeFeedbackSensitiveText(input.message).text.trim()
    if (!message) throw new AppError('VALIDATION', '反馈内容不能为空。')
    const evidencePackage = await sanitizeFeedbackEvidencePackage(input.evidencePackage)
    const form = new FormData()
    form.set('message', message)
    form.set('appVersion', input.appVersion)
    form.set('platform', input.platform)
    const evidenceBytes = new Uint8Array(evidencePackage.bytes.byteLength)
    evidenceBytes.set(evidencePackage.bytes)
    form.set(
      'evidencePackage',
      new Blob([evidenceBytes], { type: evidencePackage.mediaType }),
      evidencePackage.name
    )
    const response = await this.#fetch(`${this.#endpoints.currentBaseUrl()}/v1/feedback`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${lease.session.accessToken}` },
      body: form,
    })
    if (!response.ok) {
      if (response.status === 401) {
        await this.#throwAuthenticationError(response, lease, '反馈提交')
      }
      throw new AppError('NETWORK', `反馈提交失败：${response.status}`)
    }
    return (await response.json()) as { id: string }
  }

  /** 只按 renderer IPC 传入的封闭枚举打开官网公共页面。 */
  public async openWebsitePage(target: CloudWebsitePageTarget): Promise<void> {
    const websiteOrigin = this.#resolveWebsiteOrigin()
    const url = new URL(WebsitePagePaths[target], `${websiteOrigin}/`)
    await this.#openExternal(url.toString())
  }

  /**
   * 从已认证的 Cloud 快照打开账户链接。
   * renderer 不传 URL；main 使用前按当前官网配置精确校验 origin。
   */
  public async openAccountPage(target: CloudAccountPageTarget): Promise<void> {
    const accountPagePaths: Readonly<Record<CloudAccountPageTarget, string>> = {
      manageDevices: '/account/devices',
      credits: '/account',
    }
    const accountPagePath = accountPagePaths[target]
    if (!accountPagePath) throw new AppError('VALIDATION', '未知账户页面。')
    const websiteOrigin = this.#resolveWebsiteOrigin()
    const url = this.#requireTrustedWebsiteUrl(
      new URL(accountPagePath, `${websiteOrigin}/`).toString()
    )
    await this.#openExternal(url.toString())
  }

  public getPluginArtifactBaseUrl(): string {
    this.#requireConfigured()
    return `${this.#endpoints.currentBaseUrl()}/v1/plugins/`
  }

  public getManagedModelBaseUrl(providerId: CloudManagedModelProviderId = 'velar'): string {
    this.#requireConfigured()
    return `${this.#endpoints.currentBaseUrl()}${this.#managedModelEndpointPath(providerId)}`
  }

  /** 读取公开/当前账号可见的 Desktop 当前版本目录，并保留实际命中的可信 Cloud 源站。 */
  public async getCurrentSoftwareReleases(input: {
    readonly channel: string
    readonly platform: NodeJS.Platform
    readonly arch: string
  }): Promise<ResolvedSoftwareReleaseCatalog> {
    const search = new URLSearchParams({
      product: 'desktop',
      channel: input.channel,
      platform: input.platform,
      arch: input.arch,
    })
    const path = `/v1/releases/current?${search.toString()}`
    const result =
      input.channel === 'canary'
        ? await this.#authorizedJsonWithEndpoint<CurrentSoftwareReleaseCatalog>(path)
        : await this.#requestJsonAcrossEndpoints<CurrentSoftwareReleaseCatalog>(path, {
            method: 'GET',
            errorContext: 'VelarOS 更新目录',
          })
    return { baseUrl: result.baseUrl, catalog: result.value }
  }

  /**
   * 更新下载只接受刚由可信路由解析器返回的 Cloud base 与封闭 downloadPath。
   * stable/beta 是公开通道；canary 只把 Authorization 发给可信 Cloud，随后显式剥离凭据再跟随 GitHub 重定向。
   */
  public async fetchSoftwareReleaseArtifact(
    input: { readonly baseUrl: string; readonly downloadPath: string; readonly channel: string },
    init?: RequestInit
  ): Promise<Response> {
    const candidates = await this.#endpoints.candidates()
    if (!candidates.includes(input.baseUrl)) {
      throw new AppError('SECURITY', '更新下载源站不受信任。')
    }
    if (!/^\/v1\/releases\/download\/[A-Za-z0-9._~%-]+$/u.test(input.downloadPath)) {
      throw new AppError('SECURITY', '更新下载路径不受信任。')
    }
    const target = `${input.baseUrl}${input.downloadPath}`
    let response: Response
    if (input.channel === 'canary') {
      const lease = await this.#requireSession()
      const headers = new Headers(init?.headers)
      headers.set('Authorization', `Bearer ${lease.session.accessToken}`)
      response = await this.#fetch(target, {
        ...init,
        method: 'GET',
        redirect: 'manual',
        headers,
      })
      if (response.status === 401) {
        await this.#throwAuthenticationError(response, lease, '更新下载')
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location') ?? ''
        if (!isTrustedReleaseRedirect(location)) {
          throw new AppError('SECURITY', '更新产物重定向地址不受信任。')
        }
        response = await this.#fetch(location, {
          ...init,
          method: 'GET',
          redirect: 'follow',
        })
      }
    } else {
      response = await this.#fetch(target, {
        ...init,
        method: 'GET',
        redirect: 'follow',
      })
    }
    if (!response.ok) {
      throw new AppError('NETWORK', `更新产物下载失败：${response.status}`)
    }
    this.#endpoints.markHealthy(input.baseUrl)
    return response
  }

  public async fetchManagedModel(
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> {
    return this.fetchManagedModelForProvider('velar', input, init)
  }

  public async fetchManagedModelForProvider(
    providerId: CloudManagedModelProviderId,
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> {
    const target = new URL(input instanceof Request ? input.url : input.toString())
    const endpointPath = this.#managedModelEndpointPath(providerId)
    const candidates = await this.#endpoints.candidates()
    const trustedBase = candidates
      .map((baseUrl) => new URL(`${baseUrl}${endpointPath}/`))
      .find(
        (baseUrl) =>
          target.origin === baseUrl.origin && target.pathname.startsWith(baseUrl.pathname)
      )
    if (!trustedBase) {
      throw new AppError(
        'SECURITY',
        providerId === 'velar-dev'
          ? 'Velar Dev 模型请求地址不受信任。'
          : 'Velar 模型请求地址不受信任。'
      )
    }
    const activeBase = new URL(`${this.getManagedModelBaseUrl(providerId)}/`)
    const activeTarget = new URL(
      `${target.pathname.slice(trustedBase.pathname.length)}${target.search}`,
      activeBase
    )

    const lease = await this.#requireSession()
    const headers = new Headers(input instanceof Request ? input.headers : undefined)
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value))
    headers.set('Authorization', `Bearer ${lease.session.accessToken}`)
    if (!headers.has('Idempotency-Key')) headers.set('Idempotency-Key', crypto.randomUUID())
    const requestInput = input instanceof Request ? new Request(activeTarget, input) : activeTarget
    const response = await this.#fetch(requestInput, { ...init, headers })
    if (response.status === 401) {
      await this.#throwAuthenticationError(
        response,
        lease,
        providerId === 'velar-dev' ? 'Velar Dev 模型请求' : 'Velar 模型请求'
      )
    }
    if (response.status === 403) {
      // 管理后台可能刚撤销授权。先刷新 Cloud 快照并广播给已打开 renderer，随后保留
      // 原始 403 让本次模型调用明确失败，不能回退到另一个 provider。
      try {
        await this.#refreshAuthorizationAfterForbiddenResponse()
      } catch (error) {
        Log.tag('cloud-account').warn('模型授权被拒绝后刷新账户快照失败', error)
      }
    }
    return response
  }

  #managedModelEndpointPath(providerId: CloudManagedModelProviderId): string {
    return providerId === 'velar-dev' ? '/v1/velar-dev' : '/v1/model'
  }

  async #refreshAuthorizationAfterForbiddenResponse(): Promise<void> {
    if (this.#forbiddenSnapshotRefresh) return this.#forbiddenSnapshotRefresh
    const operation = this.#performForbiddenSnapshotRefresh().finally(() => {
      if (this.#forbiddenSnapshotRefresh === operation) this.#forbiddenSnapshotRefresh = null
    })
    this.#forbiddenSnapshotRefresh = operation
    return operation
  }

  async #performForbiddenSnapshotRefresh(): Promise<void> {
    // 如果已有账户刷新，先让它完成，再强制开始下一轮。这样旧请求不会在撤权快照之后
    // 才返回并把 renderer 覆盖回过期授权；多个并发 403 则共享同一个后继刷新。
    const inFlightSnapshot = this.#snapshotRequest?.promise
    if (inFlightSnapshot) {
      try {
        await inFlightSnapshot
      } catch (error) {
        Log.tag('cloud-account').warn('等待旧账户快照刷新失败，继续强制刷新授权真值', error)
      }
    }
    await this.getSnapshot()
  }

  public async fetchPluginResource(
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> {
    const target = new URL(input instanceof Request ? input.url : input.toString())
    const candidates = await this.#endpoints.candidates()
    const trustedBase = candidates
      .map((baseUrl) => new URL(`${baseUrl}/v1/plugins/`))
      .find(
        (baseUrl) =>
          target.origin === baseUrl.origin && target.pathname.startsWith(baseUrl.pathname)
      )
    if (!trustedBase) {
      throw new AppError('SECURITY', '插件下载地址不受信任。')
    }
    const activeBase = new URL(this.getPluginArtifactBaseUrl())
    const activeTarget = new URL(
      `${target.pathname.slice(trustedBase.pathname.length)}${target.search}`,
      activeBase
    )

    const lease = await this.#requireSession()
    const headers = new Headers(init?.headers)
    headers.set('Authorization', `Bearer ${lease.session.accessToken}`)
    const response = await this.#fetch(activeTarget, { ...init, headers })
    if (response.status === 401) {
      await this.#throwAuthenticationError(response, lease, '插件下载')
    }
    return response
  }

  async #authorizedJson<T>(path: string, options: AuthorizedJsonOptions<T> = {}): Promise<T> {
    return (await this.#authorizedJsonWithEndpoint(path, options)).value
  }

  async #authorizedJsonWithEndpoint<T>(
    path: string,
    options: AuthorizedJsonOptions<T> = {}
  ): Promise<{ readonly value: T; readonly baseUrl: string }> {
    const lease = await this.#requireSession()
    try {
      const result = await this.#requestJsonAcrossEndpoints<T>(path, {
        method: options.method ?? 'GET',
        headers: {
          ...options.headers,
          Authorization: `Bearer ${lease.session.accessToken}`,
        },
        body: options.body,
        errorContext: 'VelarOS 账户服务',
      })
      this.#assertCurrentSessionLease(lease)
      options.onSuccess?.(result.value)
      return result
    } catch (error) {
      if (isSessionAuthenticationError(error)) {
        if (!(await this.#signOutIfCurrent(lease))) {
          throw new AppError('STALE_SESSION', '账户请求使用的登录状态已被替换。', error)
        }
        this.#publishSessionInvalidationFromError(error)
      }
      throw error
    }
  }

  async #performGoogleSignIn(): Promise<CloudAccountSnapshot> {
    this.#requireConfigured()
    const deviceId = await this.#tokens.getDeviceId()
    const started = await this.#postJsonAcrossEndpoints<CloudGoogleDesktopStart>(
      '/v1/auth/google/desktop/start',
      {
        headers: { [DesktopDeviceIdHeader]: deviceId },
        errorContext: 'Google 登录',
      }
    )
    this.#requireTrustedGoogleUrl(started.authorizationUrl)
    await this.#openExternal(started.authorizationUrl)
    const localDeadline = Date.now() + GoogleSignInWaitMaxMs
    const serverDeadline = Date.parse(started.expiresAt)
    const deadline = Number.isFinite(serverDeadline)
      ? Math.min(localDeadline, serverDeadline)
      : localDeadline
    let retryAfterMs = Math.max(500, started.pollAfterMs)
    while (Date.now() < deadline) {
      await TimerScope.sleep(retryAfterMs, { label: 'CloudAccountService.googleSignInPoll' })
      const result = await this.#postJsonAcrossEndpoints<CloudGoogleDesktopSession>(
        '/v1/auth/google/desktop/session',
        {
          headers: { [DesktopDeviceIdHeader]: deviceId },
          body: {
            attemptId: started.attemptId,
            exchangeToken: started.exchangeToken,
            ...describeThisDevice(),
          },
          errorContext: 'Google 登录',
        }
      )
      if (result.status === 'pending') {
        retryAfterMs = Math.max(500, result.retryAfterMs)
        continue
      }
      await this.#storeNewSession(result.session)
      return this.getSnapshot()
    }
    throw new AppError('TIMEOUT', 'Google 登录等待超时，请重新尝试。')
  }

  #requireTrustedGoogleUrl(value: string): void {
    let url: URL
    try {
      url = new URL(value)
    } catch (error) {
      throw new AppError('SECURITY', 'Google 登录地址无效。', error)
    }
    if (url.protocol !== 'https:' || url.hostname !== 'accounts.google.com') {
      throw new AppError('SECURITY', 'Google 登录地址不受信任。')
    }
  }

  #normalizeWebsiteOrigin(value: string): string {
    let url: URL
    try {
      url = new URL(value)
    } catch (error) {
      throw new AppError('INVARIANT', 'VelarOS 官网地址配置无效。', error)
    }
    const loopback =
      url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '::1'
    if (
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.pathname !== '/' && url.pathname !== '')
    ) {
      throw new AppError('INVARIANT', 'VelarOS 官网地址必须是安全的 origin。')
    }
    return url.origin
  }

  #resolveWebsiteOrigin(): string {
    return this.#endpoints.currentWebsiteOrigin(
      this.#websiteOrigin,
      accountMarketToWebsiteMarket(this.#accountMarket)
    )
  }

  #requireTrustedWebsiteUrl(value: string): URL {
    let url: URL
    try {
      url = new URL(value)
    } catch (error) {
      throw new AppError('SECURITY', 'VelarOS 账户链接无效。', error)
    }
    const websiteOrigin = this.#resolveWebsiteOrigin()
    if (url.username || url.password || url.origin !== websiteOrigin) {
      throw new AppError('SECURITY', 'VelarOS 账户链接不受信任。')
    }
    return url
  }

  async #requireSession(): Promise<CloudAccountSessionLease> {
    this.#requireConfigured()
    await this.#sessionMutationTail
    const revision = this.#sessionRevision
    const storedSession = await this.#loadStoredSession(revision)
    if (revision !== this.#sessionRevision) return this.#requireSession()
    const session = storedSession ?? this.#session
    if (!session) {
      if (this.#pendingSessionInvalidation) {
        const reason = this.#pendingSessionInvalidation
        this.#pendingSessionInvalidation = null
        throw reason === 'device-revoked'
          ? new AppError('DEVICE_REVOKED', '此设备已从账号中下线。')
          : new AppError('SESSION_REPLACED', '此设备的登录会话已被替换。')
      }
      throw new AppError('AUTH', '请先登录 VelarOS。')
    }
    this.#session = session
    if (Date.parse(session.refreshExpiresAt) <= Date.now()) {
      await this.signOut()
      throw new AppError('AUTH', '登录状态已过期，请重新登录。')
    }
    const currentSession =
      Date.parse(session.accessExpiresAt) - Date.now() <= RefreshBeforeExpiryMs
        ? await this.#refresh(session.refreshToken)
        : session
    if (
      revision !== this.#sessionRevision ||
      currentSession.accessToken !== this.#session?.accessToken
    ) {
      throw new AppError('STALE_SESSION', '登录状态已被更新，忽略旧会话结果。')
    }
    return { session: currentSession, revision }
  }

  #loadStoredSession(revision: number): Promise<Nullable<CloudPasswordSession>> {
    if (!this.#storedSessionLoadAllowed) return Promise.resolve(null)
    if (this.#storedSessionLoad?.revision === revision) return this.#storedSessionLoad.promise

    const operation = this.#tokens.load()
    const shared = operation.finally(() => {
      if (this.#storedSessionLoad?.promise === shared) this.#storedSessionLoad = null
    })
    this.#storedSessionLoad = { revision, promise: shared }
    return shared
  }

  async #refresh(refreshToken: string): Promise<CloudPasswordSession> {
    if (this.#sessionRefresh) return this.#sessionRefresh

    const revision = this.#sessionRevision
    const operation = this.#performRefresh(refreshToken, revision)
    this.#sessionRefresh = operation
    try {
      return await operation
    } finally {
      if (this.#sessionRefresh === operation) this.#sessionRefresh = null
    }
  }

  async #performRefresh(refreshToken: string, revision: number): Promise<CloudPasswordSession> {
    let session: CloudPasswordSession
    try {
      session = await this.#postJsonAcrossEndpoints<CloudPasswordSession>(
        '/v1/auth/session/refresh',
        {
          body: { refreshToken },
          errorContext: 'VelarOS 登录续期',
        }
      )
    } catch (error) {
      if (isSessionAuthenticationError(error)) {
        const currentSession = this.#session
        if (revision !== this.#sessionRevision || currentSession?.refreshToken !== refreshToken) {
          throw new AppError('STALE_SESSION', '会话续期请求使用的登录状态已被替换。', error)
        }
        await this.signOut()
        this.#publishSessionInvalidationFromError(error)
      }
      throw error
    }
    return this.#storeSession(session, revision, refreshToken)
  }

  async #storeNewSession(session: CloudPasswordSession): Promise<void> {
    // 新登录可能替换当前账号；先锁住旧能力，使旧 Hook/agent lease 永远不能被新会话复活。
    this.#sessionAccess.setAuthenticated(false)
    this.#onAccountSnapshot(null)
    this.#pendingSessionInvalidation = null
    const revision = ++this.#sessionRevision
    await this.#mutateStoredSession(async () => {
      this.#assertCurrentSessionRevision(revision)
      // 登录身份变更时同时清除旧离线授权，防止同机切换账号后复用旧快照。
      await this.#tokens.clear()
      this.#assertCurrentSessionRevision(revision)
      await this.#tokens.save(session)
      this.#assertCurrentSessionRevision(revision)
      this.#storedSessionLoadAllowed = true
      this.#session = session
    })
  }

  async #storeSession(
    session: CloudPasswordSession,
    revision: number,
    expectedRefreshToken: string
  ): Promise<CloudPasswordSession> {
    let resolvedSession = session
    await this.#mutateStoredSession(async () => {
      this.#assertCurrentSessionRevision(revision)
      if (
        this.#tokens.saveIfCurrent &&
        !(await this.#tokens.saveIfCurrent(session, expectedRefreshToken))
      ) {
        const current = await this.#tokens.load()
        if (!current) throw new AppError('STALE_SESSION', '登录状态已被更新。')
        resolvedSession = current
      } else if (!this.#tokens.saveIfCurrent) {
        await this.#tokens.save(session)
      }
      this.#assertCurrentSessionRevision(revision)
      this.#storedSessionLoadAllowed = true
      this.#session = resolvedSession
    })
    return resolvedSession
  }

  #applySnapshot(snapshot: CloudAccountSnapshot, revision: number): void {
    this.#assertCurrentSessionRevision(revision)
    this.#accountMarket = snapshot.account.market
    this.#sessionAccess.setAuthenticated(true)
    this.#onFeatureAccess(snapshot.features)
    this.#onAccountSnapshot(snapshot)
  }

  async #mutateStoredSession<T>(mutation: () => Promise<T>): Promise<T> {
    const operation = this.#sessionMutationTail.then(mutation)
    this.#sessionMutationTail = operation.then(
      () => undefined,
      () => undefined
    )
    return operation
  }

  #assertCurrentSessionRevision(revision: number): void {
    if (revision !== this.#sessionRevision) {
      throw new AppError('STALE_SESSION', '登录状态已被更新，忽略旧会话结果。')
    }
  }

  #assertCurrentSessionLease(lease: CloudAccountSessionLease): void {
    if (
      lease.revision !== this.#sessionRevision ||
      lease.session.accessToken !== this.#session?.accessToken
    ) {
      throw new AppError('STALE_SESSION', '账户请求使用的登录状态已被替换。')
    }
  }

  async #signOutIfCurrent(lease: CloudAccountSessionLease): Promise<boolean> {
    const storedSession = await this.#tokens.load()
    if (
      storedSession &&
      (storedSession.accessToken !== lease.session.accessToken ||
        storedSession.refreshToken !== lease.session.refreshToken)
    ) {
      this.#session = storedSession
      return false
    }
    try {
      this.#assertCurrentSessionLease(lease)
    } catch (error) {
      if (error instanceof AppError && error.code === 'STALE_SESSION') return false
      throw error
    }
    await this.signOut()
    return true
  }

  async #throwAuthenticationError(
    response: Response,
    lease: CloudAccountSessionLease,
    context: string
  ): Promise<never> {
    let invalidationReason: Nullable<CloudAccountSessionInvalidatedReason> = null
    try {
      const payload = (await response.clone().json()) as {
        readonly error?: { readonly details?: { readonly reason?: unknown } }
      }
      const reason = payload.error?.details?.reason
      if (reason === 'desktop_session_replaced') invalidationReason = 'session-replaced'
      if (reason === 'desktop_device_revoked') invalidationReason = 'device-revoked'
    } catch {
      // arch-guard:silent-catch-ok 错误正文不是协议必需项，401 仍按普通失效处理。
    }
    if (!(await this.#signOutIfCurrent(lease))) {
      throw new AppError('STALE_SESSION', '账户请求使用的登录状态已被替换。')
    }
    if (invalidationReason) {
      this.#markSessionInvalidated(invalidationReason)
      throw invalidationReason === 'device-revoked'
        ? new AppError('DEVICE_REVOKED', '此设备已从账号中下线。')
        : new AppError('SESSION_REPLACED', '此设备的登录会话已被替换。')
    }
    throw new AppError('AUTH', `${context}时登录状态已失效，请重新登录。`)
  }

  async #releaseOfflineSeat(session: CloudPasswordSession, deviceId: string): Promise<void> {
    try {
      await this.#requestJsonAcrossEndpoints('/v1/auth/session/logout', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          [DesktopDeviceIdHeader]: deviceId,
        },
        body: { refreshToken: session.refreshToken },
        errorContext: 'VelarOS 退出登录',
      })
    } catch (error) {
      // 离线退出仍应立即清除本机凭据；Cloud 端设备占用会在离线授权到期后自动释放。
      const log = Log.tag('cloud-account')
      if (isSessionAuthenticationError(error)) {
        log.warn(`Cloud 端离线授权占用释放失败：${error.message}`)
        return
      }
      log.warn('Cloud 端离线授权占用释放失败', error)
    }
  }

  #requireConfigured(): void {
    if (!this.#endpoints.currentBaseUrl()) {
      throw new AppError('UNAVAILABLE', 'VelarOS Cloud 地址尚未配置。')
    }
  }

  async #postJsonAcrossEndpoints<T>(
    path: string,
    options: Omit<JsonRequestOptions, 'method' | 'url'> = {}
  ): Promise<T> {
    return (
      await this.#runAcrossEndpoints((baseUrl) =>
        this.#http.postJson<T>(`${baseUrl}${path}`, options)
      )
    ).value
  }

  async #requestJsonAcrossEndpoints<T>(
    path: string,
    options: Omit<JsonRequestOptions, 'url'>
  ): Promise<{ readonly value: T; readonly baseUrl: string }> {
    return this.#runAcrossEndpoints((baseUrl) =>
      this.#http.requestJson<T>({ ...options, url: `${baseUrl}${path}` })
    )
  }

  async #runAcrossEndpoints<T>(
    operation: (baseUrl: string) => Promise<T>
  ): Promise<{ readonly value: T; readonly baseUrl: string }> {
    const candidates = await this.#endpoints.candidates()
    let lastError: unknown
    for (const baseUrl of candidates) {
      try {
        const value = await operation(baseUrl)
        this.#endpoints.markHealthy(baseUrl)
        return { value, baseUrl }
      } catch (error) {
        lastError = error
        if (!this.#isOfflineFallbackError(error)) throw error
      }
    }
    throw lastError ?? new AppError('NETWORK', 'VelarOS Cloud 暂时不可用。')
  }

  #isOfflineFallbackError(error: unknown): boolean {
    return (
      error instanceof AppError &&
      (error.code === 'NETWORK' || error.code === 'TIMEOUT' || error.code === 'UNAVAILABLE')
    )
  }

  #suspendCloudAccess(): void {
    this.#accountMarket = undefined
    this.#sessionAccess.setAuthenticated(false)
    this.#onFeatureAccess(null)
    this.#onAccountSnapshot(null)
  }

  #publishSessionInvalidationFromError(error: AppError): void {
    if (error.code === 'DEVICE_REVOKED') this.#markSessionInvalidated('device-revoked')
    if (error.code === 'SESSION_REPLACED') this.#markSessionInvalidated('session-replaced')
  }

  #markSessionInvalidated(reason: CloudAccountSessionInvalidatedReason): void {
    this.#pendingSessionInvalidation = reason
    for (const listener of this.#sessionInvalidatedListeners) {
      try {
        listener({ reason })
      } catch (error) {
        Log.tag('cloud-account').warn('广播账号会话失效事件失败', error)
      }
    }
  }

  public flushProductAnalytics(): Promise<void> {
    const operation = this.#productAnalyticsOperationTail.then(() => this.#recordActiveUse())
    this.#productAnalyticsOperationTail = operation.catch((error: unknown) => {
      Log.tag('product-analytics').warn('产品改进数据队列执行失败', error)
    })
    return operation
  }

  public async recordProductAnalyticsConsent(decision: 'allowed' | 'declined'): Promise<void> {
    const installationId = await this.#tokens.getDeviceId()
    await this.#requestJsonAcrossEndpoints<{ readonly recorded: true }>('/v1/analytics/consent', {
      method: 'POST',
      headers: this.#productAnalyticsHeaders(installationId),
      body: {
        eventId: crypto.randomUUID(),
        installationId,
        product: 'desktop',
        decision,
        noticeVersion: 1,
        occurredAt: new Date().toISOString(),
      },
      errorContext: '记录产品改进选择',
    })
  }

  async #recordActiveUse(): Promise<void> {
    const now = Date.now()
    const elapsedSeconds = Math.floor(
      Math.min(90, Math.max(0, (now - this.#lastActiveSampleAt) / 1_000))
    )
    this.#lastActiveSampleAt = now
    if (this.#isActivelyUsed() && elapsedSeconds >= 1) {
      if (this.#tokens.consumeOfflineActiveSeconds) {
        await this.#tokens.consumeOfflineActiveSeconds(elapsedSeconds)
      }
      if (this.#isProductAnalyticsEnabled()) {
        this.#pendingProductActiveSeconds = Math.min(
          MaximumProductAnalyticsSampleSeconds,
          this.#pendingProductActiveSeconds + elapsedSeconds
        )
        desktopProductAnalyticsMetrics.recordActiveSeconds(elapsedSeconds)
      }
    }
    if (!this.#isProductAnalyticsEnabled()) {
      this.#pendingProductActiveSeconds = 0
      desktopProductAnalyticsMetrics.discardPending()
      return
    }
    if (!this.#isProductAnalyticsReady()) {
      if (this.#pendingProductActiveSeconds >= FirstProductAnalyticsReportSeconds) {
        this.#onProductAnalyticsNoticeRequired()
      }
      return
    }
    if (this.#pendingProductActiveSeconds < 1) return
    try {
      if (!(await this.#reserveProductAnalyticsUpload(now))) return
      const activeSeconds = this.#pendingProductActiveSeconds
      const metrics = desktopProductAnalyticsMetrics.capture()
      const installationId = await this.#tokens.getDeviceId()
      const headers = this.#productAnalyticsHeaders(installationId)
      const workspaceRows = [...metrics.workspaces.entries()]
        .slice(0, 32)
        .map(([workspacePath, workspace]) => ({
          workspaceId: createHash('sha256')
            .update(`${installationId}\0${workspacePath}`)
            .digest('hex'),
          ...workspace,
        }))
      let remainingWorkspaceSeconds = activeSeconds
      const workspaces = workspaceRows.map((workspace) => {
        const workspaceSeconds = Math.min(workspace.activeSeconds, remainingWorkspaceSeconds)
        remainingWorkspaceSeconds -= workspaceSeconds
        return { ...workspace, activeSeconds: workspaceSeconds }
      })
      await this.#requestJsonAcrossEndpoints<{ readonly recorded: true }>(
        '/v1/analytics/activity',
        {
          method: 'POST',
          headers,
          body: {
            eventId: crypto.randomUUID(),
            sessionId: this.#productAnalyticsSessionId,
            installationId,
            product: 'desktop',
            occurredAt: new Date(now).toISOString(),
            activeSeconds,
            appVersion: this.#productAnalytics.appVersion,
            platform: this.#productAnalytics.platform,
            arch: this.#productAnalytics.arch,
            conversationCount: metrics.conversationCount,
            toolCallCount: metrics.toolCallCount,
            toolSuccessCount: metrics.toolSuccessCount,
            toolFailureCount: metrics.toolFailureCount,
            inputTokens: metrics.inputTokens,
            outputTokens: metrics.outputTokens,
            peakContextWindowPercent: metrics.peakContextWindowPercent,
            workspaces,
            models: [...metrics.models.values()].slice(0, 32),
            counters: [...metrics.counters].slice(0, 32).map(([name, count]) => ({ name, count })),
          },
        }
      )
      this.#pendingProductActiveSeconds = Math.max(
        0,
        this.#pendingProductActiveSeconds - activeSeconds
      )
      desktopProductAnalyticsMetrics.commit(metrics)
    } catch (error) {
      if (now - this.#lastActivityWarningAt >= 15 * 60 * 1_000) {
        this.#lastActivityWarningAt = now
        Log.tag('cloud-account').warn(`Desktop 使用状态暂未同步：${AppError.getMessage(error)}`)
      }
    }
  }

  /**
   * 产品改进上报的请求头：已登录才附带 Authorization。
   *
   * 请求头里「键缺席」与「值为 undefined」不等价（后者会被序列化成字符串 "undefined"），
   * 所以先构造对象、再按条件赋值。
   */
  #productAnalyticsHeaders(installationId: string): Record<string, string> {
    const headers: Record<string, string> = { [DesktopDeviceIdHeader]: installationId }
    const accessToken = this.#session?.accessToken
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`
    return headers
  }

  async #reserveProductAnalyticsUpload(now: number): Promise<boolean> {
    if (!this.#productAnalyticsRateLimitLoaded) {
      this.#lastProductAnalyticsAttemptAt =
        (await this.#tokens.loadProductAnalyticsLastAttemptAt?.()) ?? null
      this.#productAnalyticsRateLimitLoaded = true
    }
    if (
      this.#lastProductAnalyticsAttemptAt !== null &&
      now - this.#lastProductAnalyticsAttemptAt < ProductAnalyticsUploadIntervalMs
    )
      return false
    this.#lastProductAnalyticsAttemptAt = now
    await this.#tokens.saveProductAnalyticsLastAttemptAt?.(now)
    return true
  }
}
