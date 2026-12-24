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
  type CloudVelarManagedModelConfig,
  type CloudWebsitePageTarget,
  type PersonTemplate,
} from '@velaros/ipc'

import type { CloudEndpointResolverApi } from '@velaros-ai/host-runtime/CloudRouting'
import { accountMarketToWebsiteMarket } from '@velaros-ai/host-runtime/OfficialWebsite'
import {
  isReleaseEventStream,
  requestReleaseEvents,
} from '@velaros-ai/host-runtime/ReleaseUpdateEvents'
import { isNull, Log, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'
import type { ModelPricingCatalog } from '@velaros-ai/velaros/model/contracts'

import { areCloudAccountSnapshotsEqual } from '@shared/CloudAccountSnapshot'
import { userFacingError } from '@shared/UserFacingError'

import {
  acceptOnlineAccountRuntime,
  resolveOfflineAccountSnapshot,
} from '../../domain/rules/AccountOffline'
import {
  DesktopDeviceIdHeader,
  GoogleSignInWaitMaxMs,
  isOfflineFallbackError,
  isSessionAuthenticationError,
  isTrustedReleaseRedirect,
  managedModelEndpointPath,
  normalizeWebsiteOrigin,
  PublicModelCostCatalogCacheMs,
  RefreshBeforeExpiryMs,
  requireTrustedGoogleUrl,
  WebsitePagePaths,
} from '../../domain/rules/AccountSession'
import {
  createPersonTemplateSnapshot,
  PersonTemplateCatalogResponseSchema,
} from '../../domain/rules/PeopleRules'
import type {
  AuthorizedJsonOptions,
  CloudAccountHttpClient,
  CloudAccountSessionInvalidatedListener,
  CloudAccountSessionInvalidatedReason,
  CloudAccountSessionLease,
  CloudOfflineRuntimeCache,
  DesktopProductAnalyticsMetadata,
} from '../../domain/types/AccountTypes'
import type {
  CurrentSoftwareReleaseCatalog,
  DesktopUpdateProfile,
  ResolvedSoftwareReleaseCatalog,
  SoftwareReleaseDownload,
} from '../../domain/types/UpdatesTypes'
import { recoveryAssetUrl } from '../../domain/rules/UpdatesRules'
import type { JsonRequestOptions } from '../../infrastructure/HttpClient'
import type { SessionAccessApi } from '../runtime/SessionAccess'
import { CloudSessionState } from '../state/CloudSessionState'
import type { ProductAnalyticsMetricsApi } from '../state/ProductAnalyticsMetrics'

import { ProductAnalyticsUploader } from './ProductAnalyticsUploader'

interface CloudAccountSessionStore {
  getDeviceId(): Promise<string>
  load(): Promise<Nullable<CloudPasswordSession>>
  save(session: CloudPasswordSession): Promise<void>
  saveIfCurrent(session: CloudPasswordSession, expectedRefreshToken: string): Promise<boolean>
  /** 指定凭据时原子核对后清除；null 表示已变更，false 表示其他产品仍在使用。 */
  clear(expectedSession?: CloudPasswordSession): Promise<Nullable<boolean>>
  loadOfflineRuntime(): Promise<Nullable<CloudOfflineRuntimeCache>>
  saveOfflineRuntime(runtime: CloudOfflineRuntimeCache): Promise<void>
  consumeOfflineActiveSeconds(seconds: number): Promise<void>
  loadProductAnalyticsLastAttemptAt(): Promise<Nullable<number>>
  saveProductAnalyticsLastAttemptAt(timestamp: number): Promise<void>
}

export interface CloudAccountServiceOptions {
  readonly endpoint: CloudEndpointResolverApi
  readonly websiteOrigin: string
  readonly http: CloudAccountHttpClient
  readonly tokens: CloudAccountSessionStore
  readonly openExternal: (url: string) => Promise<void>
  readonly fetch?: typeof fetch
  readonly fetchArtifact?: (url: string, init: RequestInit) => Promise<Response>
  readonly sessionAccess: SessionAccessApi
  readonly readDeviceMetadata: () => { deviceName?: string; devicePlatform: string }
  readonly prepareFeedback: (input: CloudFeedbackSubmission) => Promise<FormData>
  readonly metrics: ProductAnalyticsMetricsApi
  readonly productAnalytics: DesktopProductAnalyticsMetadata
  readonly isActivelyUsed?: () => boolean
  readonly onAccountSnapshot?: (snapshot: Nullable<CloudAccountSnapshot>) => void
  readonly isProductAnalyticsEnabled?: () => boolean
  readonly isProductAnalyticsReady?: () => boolean
  readonly onProductAnalyticsNoticeRequired?: () => void
}

/** Cloud 会话、授权请求与账号产品接口。 */
export interface CloudAccountServiceApi {
  signIn(email: string, password: string): Promise<CloudAccountSnapshot>
  getAccountSession(): Nullable<{ readonly accountId: string; readonly sessionFamilyId: string }>
  subscribeSessionEnded(listener: () => void): () => void
  ensureCredentialStorageAccess(): Promise<void>
  signOut(): Promise<void>
  signInWithGoogle(): Promise<CloudAccountSnapshot>
  subscribeSessionInvalidated(listener: CloudAccountSessionInvalidatedListener): () => void
  getSnapshot(): Promise<CloudAccountSnapshot>
  getRewards(): Promise<CloudAccountRewardsSnapshot>
  getPublicModelCostCatalog(): Promise<ModelPricingCatalog>
  updateManagedModelSelection(model: string): Promise<CloudVelarManagedModelConfig>
  submitFeedback(input: CloudFeedbackSubmission): Promise<{ id: string }>
  openWebsitePage(target: CloudWebsitePageTarget): Promise<void>
  openAccountPage(target: CloudAccountPageTarget): Promise<void>
  getManagedModelBaseUrl(providerId?: CloudManagedModelProviderId): string
  getCurrentSoftwareReleases(input: {
    readonly channel: string
    readonly platform: NodeJS.Platform
    readonly arch: string
    readonly profile?: DesktopUpdateProfile
  }): Promise<ResolvedSoftwareReleaseCatalog>
  openSoftwareReleaseEvents(
    channel: string,
    signal: AbortSignal,
    profile?: DesktopUpdateProfile
  ): Promise<Response>
  getPluginManifest(signal: AbortSignal): Promise<{ baseUrl: string; value: unknown }>
  fetchPluginArtifact(
    input: { baseUrl: string; file: string },
    signal: AbortSignal
  ): Promise<Response>
  fetchSoftwareReleaseArtifact(
    input: SoftwareReleaseDownload,
    init?: RequestInit
  ): Promise<Response>
  fetchManagedModel(input: string | URL | Request, init?: RequestInit): Promise<Response>
  fetchManagedModelForProvider(
    providerId: CloudManagedModelProviderId,
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response>
  flushProductAnalytics(force?: boolean): Promise<void>
  recordProductAnalyticsConsent(
    decision: 'allowed' | 'declined',
    signal?: AbortSignal
  ): Promise<void>
}

/** 服务端已轮换、但本机安全存储尚未提交的凭据；只留在当前登录代次的内存中。 */
interface PendingSessionRefresh {
  readonly session: CloudPasswordSession
  readonly revision: number
  readonly expectedRefreshToken: string
}

export class CloudAccountService implements CloudAccountServiceApi {
  readonly #endpoints: CloudEndpointResolverApi
  readonly #desktopVersion: string
  readonly #websiteOrigin: string
  readonly #http: CloudAccountHttpClient
  readonly #tokens: CloudAccountSessionStore
  readonly #openExternal: (url: string) => Promise<void>
  readonly #fetch: typeof fetch
  readonly #fetchArtifact: (url: string, init: RequestInit) => Promise<Response>
  readonly #sessionAccess: SessionAccessApi
  readonly #onAccountSnapshot: (snapshot: Nullable<CloudAccountSnapshot>) => void
  #publishedSnapshot: Nullable<CloudAccountSnapshot> = null
  #snapshotSessionFamilyId: Nullable<string> = null
  readonly #sessionEndedListeners = new Set<() => void>()
  readonly #analytics: ProductAnalyticsUploader
  readonly #state = new CloudSessionState()
  #pendingRefresh: Nullable<PendingSessionRefresh> = null
  #forbiddenSnapshotRefresh: Nullable<Promise<void>> = null
  #googleSignIn: Nullable<Promise<CloudAccountSnapshot>> = null
  #publicModelCostCatalogCache: Nullable<{
    catalog: ModelPricingCatalog
    expiresAt: number
  }> = null
  #accountMarket: CloudAccountSnapshot['account']['market']
  readonly #sessionInvalidatedListeners = new Set<CloudAccountSessionInvalidatedListener>()
  readonly #readDeviceMetadata: CloudAccountServiceOptions['readDeviceMetadata']
  readonly #prepareFeedback: CloudAccountServiceOptions['prepareFeedback']

  constructor(options: CloudAccountServiceOptions) {
    this.#desktopVersion = options.productAnalytics.appVersion
    this.#endpoints = options.endpoint
    this.#websiteOrigin = normalizeWebsiteOrigin(options.websiteOrigin)
    this.#http = options.http
    this.#tokens = options.tokens
    this.#openExternal = options.openExternal
    this.#fetch = options.fetch ?? fetch
    this.#fetchArtifact = options.fetchArtifact ?? this.#fetch
    this.#sessionAccess = options.sessionAccess
    this.#onAccountSnapshot = options.onAccountSnapshot ?? (() => undefined)
    this.#readDeviceMetadata = options.readDeviceMetadata
    this.#prepareFeedback = options.prepareFeedback
    this.#analytics = new ProductAnalyticsUploader({
      tokens: options.tokens,
      metrics: options.metrics,
      metadata: options.productAnalytics,
      isActivelyUsed: options.isActivelyUsed ?? (() => true),
      isEnabled: options.isProductAnalyticsEnabled ?? (() => true),
      isReady: options.isProductAnalyticsReady ?? (() => true),
      onNoticeRequired: options.onProductAnalyticsNoticeRequired ?? (() => undefined),
      accessToken: () => toNullable(this.#state.session?.accessToken),
      postConsent: async (headers, body, signal) => {
        await this.#requestJsonAcrossEndpoints('/v1/analytics/consent', {
          method: 'POST',
          signal,
          headers,
          body,
          errorContext: '记录产品改进选择',
        })
      },
      postActivity: async (request, assertConsent) => {
        await this.#runAcrossEndpoints((baseUrl) => {
          assertConsent()
          return this.#http.requestJson({ ...request, url: `${baseUrl}/v1/analytics/activity` })
        })
      },
    })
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
          ...this.#readDeviceMetadata(),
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
    this.#pendingRefresh = null
    const session = this.#state.session
    this.#state.beginLogout()
    this.#endAccountSession()
    this.#publishSnapshot(null)
    const [releaseSharedSession] = await Promise.all([
      this.#state.mutateStored(() => this.#tokens.clear()),
      this.#sessionAccess.waitForTransition(),
    ])
    if (session && releaseSharedSession) await this.#releaseOfflineSeat(session)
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

  /** 只交付与已核验快照相符的本机会话，外部调用不触发账号读取或续期。 */
  public getAccountSession(): ReturnType<CloudAccountServiceApi['getAccountSession']> {
    const session = this.#state.session
    const snapshot = this.#publishedSnapshot
    if (
      !this.#sessionAccess.authenticated ||
      !session ||
      !snapshot ||
      session.account.id !== snapshot.account.id ||
      session.sessionFamilyId !== this.#snapshotSessionFamilyId
    )
      return null
    const now = Date.now()
    const expiresAt = snapshot.runtime?.leaseExpiresAt
    if (
      !(Date.parse(session.refreshExpiresAt) > now) ||
      (expiresAt && !(Date.parse(expiresAt) > now))
    )
      return null
    return { accountId: session.account.id, sessionFamilyId: session.sessionFamilyId }
  }

  /** 退出或替换登录身份时同步通知；临时不可用和正常重启可恢复原会话。 */
  public subscribeSessionEnded(listener: () => void): () => void {
    this.#sessionEndedListeners.add(listener)
    return () => this.#sessionEndedListeners.delete(listener)
  }

  #endAccountSession(): void {
    this.#sessionAccess.setAuthenticated(false)
    for (const listener of this.#sessionEndedListeners) {
      try {
        listener()
      } catch (error) {
        Log.tag('cloud-account').caught('清理已结束的账户授权失败', error)
      }
    }
  }

  public getSnapshot(): Promise<CloudAccountSnapshot> {
    return this.#state.shareSnapshot((revision) => this.#loadSnapshot(revision))
  }

  public getRewards(): Promise<CloudAccountRewardsSnapshot> {
    return this.#authorizedJson<CloudAccountRewardsSnapshot>('/v1/account/rewards')
  }

  async #loadSnapshot(revision: number): Promise<CloudAccountSnapshot> {
    await this.flushProductAnalytics()
    const deviceId = await this.#tokens.getDeviceId()
    this.#state.assertRevision(revision)
    try {
      const online = await this.#authorizedJsonWithEndpoint<CloudAccountRuntimeResponse>(
        '/v1/account/runtime',
        { headers: { [DesktopDeviceIdHeader]: deviceId } }
      )
      const previous = await this.#tokens.loadOfflineRuntime()
      this.#state.assertRevision(revision)
      const cache = acceptOnlineAccountRuntime(
        online.value,
        online.baseUrl,
        previous,
        new Date(),
        this.#endpoints.expectedDataSourceId(online.baseUrl),
        this.#state.session?.sessionFamilyId,
        deviceId
      )
      // 离线授权与登录凭据共享提交顺序；退出/切账号的 clear 必须排在旧写入之后。
      await this.#state.mutateStored(async () => {
        this.#state.assertRevision(revision)
        await this.#tokens.saveOfflineRuntime(cache)
      })
      const snapshot: CloudAccountSnapshot = {
        ...online.value.snapshot,
        runtime: { connection: 'online', endpoint: online.baseUrl },
      }
      this.#applySnapshot(snapshot, revision, cache.offlineLease.payload.sessionFamilyId)
      return snapshot
    } catch (error) {
      // 授权请求已核对身份并清除失效会话，保留这次主动失效的具体原因。
      if (isSessionAuthenticationError(error)) throw error
      // 旧请求的失败同样不能锁住新账号，也不能从旧缓存重新开启已经退出的会话。
      this.#state.assertRevision(revision)
      if (!isOfflineFallbackError(error)) {
        if (error instanceof AppError && error.code === 'SECURITY') this.#suspendCloudAccess()
        throw error
      }
      const cache = await this.#tokens.loadOfflineRuntime()
      this.#state.assertRevision(revision)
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
      this.#applySnapshot(snapshot, revision, cache.offlineLease.payload.sessionFamilyId)
      return snapshot
    }
  }

  /** 公开人才简历独立于账号登录，使用相同的服务器路由与响应校验。 */
  public async listPersonTemplates(signal?: AbortSignal): Promise<readonly PersonTemplate[]> {
    signal?.throwIfAborted()
    this.#requireConfigured()
    const { value: response } = await this.#requestJsonAcrossEndpoints<unknown>(
      '/v1/people/templates',
      { method: 'GET', errorContext: '公开人才库目录', signal }
    )
    const catalog = PersonTemplateCatalogResponseSchema.safeParse(response)
    if (!catalog.success)
      throw userFacingError(
        'VALIDATION',
        'Server person template catalog is invalid.',
        {
          key: 'errors.people.serverCatalogInvalid',
        },
        { cause: catalog.error }
      )
    return Object.freeze(catalog.data.templates.map(createPersonTemplateSnapshot))
  }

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
    const form = await this.#prepareFeedback(input)
    this.#state.assertLease(lease)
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

  public getManagedModelBaseUrl(providerId: CloudManagedModelProviderId = 'velaros'): string {
    this.#requireConfigured()
    return `${this.#endpoints.currentBaseUrl()}${managedModelEndpointPath(providerId)}`
  }

  /** 读取公开/当前账号可见的 Desktop 当前版本目录，并保留实际命中的可信 Cloud 源站。 */
  public async getCurrentSoftwareReleases(input: {
    readonly channel: string
    readonly platform: NodeJS.Platform
    readonly arch: string
    readonly profile?: DesktopUpdateProfile
  }): Promise<ResolvedSoftwareReleaseCatalog> {
    const search = new URLSearchParams({
      product: 'desktop',
      channel: input.channel,
      platform: input.platform,
      arch: input.arch,
    })
    if (input.profile) search.set('profile', input.profile)
    const path = `/v1/releases/current?${search.toString()}`
    let result: { baseUrl: string; value: CurrentSoftwareReleaseCatalog }
    try {
      result = await this.#requestJsonAcrossEndpoints<CurrentSoftwareReleaseCatalog>(path, {
        method: 'GET',
        errorContext: 'VelarOS 更新目录',
      })
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== 'AUTH') throw error
      result = await this.#authorizedJsonWithEndpoint<CurrentSoftwareReleaseCatalog>(path)
    }
    return { baseUrl: result.baseUrl, catalog: result.value }
  }

  public async openSoftwareReleaseEvents(
    channel: string,
    signal: AbortSignal,
    profile?: DesktopUpdateProfile
  ): Promise<Response> {
    const search = new URLSearchParams({ product: 'desktop', channel })
    if (profile) search.set('profile', profile)
    let lastError: unknown
    for (const baseUrl of await this.#endpoints.candidates()) {
      signal.throwIfAborted()
      const url = `${baseUrl}/v1/releases/events?${search}`
      try {
        let response = await requestReleaseEvents(this.#fetch, url, signal)
        if (response.status === 401) {
          await response.body?.cancel()
          const lease = await this.#requireSession()
          signal.throwIfAborted()
          response = await requestReleaseEvents(this.#fetch, url, signal, lease.session.accessToken)
        }
        if (isReleaseEventStream(response)) {
          this.#endpoints.markHealthy(baseUrl)
          return response
        }
        await response.body?.cancel()
        lastError = new AppError('NETWORK', `Update event stream returned HTTP ${response.status}.`)
      } catch (error) {
        signal.throwIfAborted()
        Log.tag('cloud-account').debug('更新事件连接失败，尝试其他源站', { baseUrl, error })
        lastError = error
      }
    }
    throw lastError ?? new AppError('NETWORK', 'No VelarOS Cloud endpoint for update events.')
  }

  /**
   * 更新下载只接受刚由可信路由解析器返回的 Cloud base 与封闭 downloadPath。
   * 所有通道先匿名请求，仅在 Cloud 明确要求登录时再使用会话；跳转下载不携带账户信息。
   */
  public async fetchSoftwareReleaseArtifact(
    input: SoftwareReleaseDownload,
    init?: RequestInit
  ): Promise<Response> {
    const candidates = await this.#endpoints.candidates()
    if (!candidates.includes(input.baseUrl)) {
      throw new AppError('SECURITY', '更新下载源站不受信任。')
    }
    if (!/^\/v1\/releases\/download\/[A-Za-z0-9._~%-]+$/u.test(input.artifact.downloadPath)) {
      throw new AppError('SECURITY', '更新下载路径不受信任。')
    }
    const target = `${input.baseUrl}${input.artifact.downloadPath}`
    const headers = new Headers()
    const requested = new Headers(init?.headers)
    for (const name of ['Range', 'If-Range', 'Accept-Encoding']) {
      const value = requested.get(name)
      if (value) headers.set(name, value)
    }
    const options: RequestInit = {
      signal: init?.signal,
      method: 'GET',
      credentials: 'omit',
      redirect: 'manual',
      headers,
    }
    const recovery = recoveryAssetUrl(input.artifact)
    let response: Response
    try {
      response = await this.#fetchArtifact(target, options)
      if (response.status === 401) {
        await response.body?.cancel()
        return this.#authorizedDownload(target, options)
      }
      response = await this.#resolveReleaseRedirect(response, options)
    } catch (error) {
      init?.signal?.throwIfAborted()
      if (!recovery || (error instanceof AppError && error.code !== 'NETWORK')) throw error
      Log.tag('cloud-account').warn('更新请求失败，改用 GitHub 发行库', {
        version: input.artifact.version,
      })
      return this.#recoverDownload(recovery, options)
    }
    if (!response.ok) {
      await response.body?.cancel()
      if (recovery && response.status >= 500) return this.#recoverDownload(recovery, options)
      throw new AppError('UNAVAILABLE', `更新产物下载失败：${response.status}`)
    }
    this.#endpoints.markHealthy(input.baseUrl)
    return response
  }

  async #authorizedDownload(target: string, options: RequestInit): Promise<Response> {
    options.signal?.throwIfAborted()
    const lease = await this.#requireSession()
    const headers = new Headers(options.headers)
    headers.set('Authorization', `Bearer ${lease.session.accessToken}`)
    const response = await this.#fetchArtifact(target, { ...options, headers })
    if (response.status === 401) await this.#throwAuthenticationError(response, lease, '更新下载')
    const download = await this.#resolveReleaseRedirect(response, options)
    if (download.ok) return download
    await download.body?.cancel()
    throw new AppError('UNAVAILABLE', `Authorized download returned HTTP ${download.status}.`)
  }

  async #recoverDownload(url: string, options: RequestInit): Promise<Response> {
    options.signal?.throwIfAborted()
    const response = await this.#fetch(url, { ...options, redirect: 'follow' })
    if (response.ok) return response
    await response.body?.cancel()
    throw new AppError('NETWORK', `GitHub release download returned HTTP ${response.status}.`)
  }

  async #resolveReleaseRedirect(response: Response, options: RequestInit): Promise<Response> {
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location') ?? ''
      await response.body?.cancel()
      if (!isTrustedReleaseRedirect(location))
        throw new AppError('SECURITY', '更新产物重定向地址不受信任。')
      response = await this.#fetch(location, { ...options, redirect: 'follow' })
    }
    return response
  }

  public getPluginManifest(signal: AbortSignal): Promise<{ baseUrl: string; value: unknown }> {
    const accessToken = this.#state.session?.accessToken
    return this.#requestJsonAcrossEndpoints(
      `/v1/plugins/manifest.json?desktopVersion=${encodeURIComponent(this.#desktopVersion)}`,
      {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
        signal,
      }
    )
  }

  public async fetchPluginArtifact(
    input: { baseUrl: string; file: string },
    signal: AbortSignal
  ): Promise<Response> {
    if (
      !(await this.#endpoints.candidates()).includes(input.baseUrl) ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.(?:tar\.gz|zip)$/u.test(input.file)
    )
      throw new AppError('SECURITY', 'Untrusted plugin download target')
    const accessToken = this.#state.session?.accessToken
    let response = await this.#fetchArtifact(
      `${input.baseUrl}/v1/plugins/${input.file}?desktopVersion=${encodeURIComponent(this.#desktopVersion)}`,
      {
        signal,
        credentials: 'omit',
        redirect: 'manual',
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
      }
    )
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location') ?? ''
      await response.body?.cancel()
      if (!isTrustedReleaseRedirect(location))
        throw new AppError('SECURITY', 'Untrusted plugin artifact redirect')
      // 产物源只接收公开请求，Cloud 凭据止于第一跳。
      response = await this.#fetch(location, { signal, credentials: 'omit', redirect: 'follow' })
    }
    return response
  }

  public async fetchManagedModel(
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> {
    return this.fetchManagedModelForProvider('velaros', input, init)
  }

  public async fetchManagedModelForProvider(
    providerId: CloudManagedModelProviderId,
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> {
    const target = new URL(input instanceof Request ? input.url : input.toString())
    const endpointPath = managedModelEndpointPath(providerId)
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
    const inFlightSnapshot = this.#state.pendingSnapshot
    if (inFlightSnapshot) {
      try {
        await inFlightSnapshot
      } catch (error) {
        Log.tag('cloud-account').warn('等待旧账户快照刷新失败，继续强制刷新授权真值', error)
      }
    }
    await this.getSnapshot()
  }

  async #authorizedJson<T>(path: string, options: AuthorizedJsonOptions = {}): Promise<T> {
    return (await this.#authorizedJsonWithEndpoint<T>(path, options)).value
  }

  async #authorizedJsonWithEndpoint<T>(
    path: string,
    options: AuthorizedJsonOptions = {}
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
      this.#state.assertLease(lease)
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
    requireTrustedGoogleUrl(started.authorizationUrl)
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
            ...this.#readDeviceMetadata(),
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
    await this.#state.waitForMutation()
    const revision = this.#state.revision
    const storedSession = await this.#state.loadStored(revision, () => this.#tokens.load())
    if (revision !== this.#state.revision) return this.#requireSession()
    const session = storedSession ?? this.#state.session
    if (!session) {
      if (this.#state.pendingInvalidation) {
        const reason = this.#state.pendingInvalidation
        this.#state.pendingInvalidation = null
        throw reason === 'device-revoked'
          ? new AppError('DEVICE_REVOKED', '此设备已从账号中下线。')
          : new AppError('SESSION_REPLACED', '此设备的登录会话已被替换。')
      }
      throw new AppError('AUTH', '请先登录 VelarOS。')
    }
    await this.#adoptStoredSession(session, revision)
    if (Date.parse(session.refreshExpiresAt) <= Date.now()) {
      if (!(await this.#signOutIfCurrent({ session, revision }))) {
        throw userFacingError('STALE_SESSION', '清理过期凭据时登录状态已更新。', {
          key: 'errors.account.sessionChanged',
        })
      }
      throw new AppError('AUTH', '登录状态已过期，请重新登录。')
    }
    const currentSession =
      Date.parse(session.accessExpiresAt) - Date.now() <= RefreshBeforeExpiryMs
        ? await this.#state.shareRefresh((revision) =>
            this.#performRefresh(session.refreshToken, revision)
          )
        : session
    if (
      revision !== this.#state.revision ||
      currentSession.accessToken !== this.#state.session?.accessToken
    ) {
      throw new AppError('STALE_SESSION', '登录状态已被更新，忽略旧会话结果。')
    }
    return { session: currentSession, revision }
  }

  async #performRefresh(refreshToken: string, revision: number): Promise<CloudPasswordSession> {
    const pending = this.#pendingRefresh
    if (pending?.revision === revision && pending.expectedRefreshToken === refreshToken)
      return this.#commitRefresh(pending)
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
        const currentSession = this.#state.session
        const staleSessionError = new AppError(
          'STALE_SESSION',
          '会话续期请求使用的登录状态已被替换。',
          error
        )
        if (revision !== this.#state.revision || currentSession?.refreshToken !== refreshToken) {
          throw staleSessionError
        }
        // 其他实例可能已续期并保存新凭据；旧请求失败不能注销它刚写入的共享会话。
        if (!(await this.#signOutIfCurrent({ session: currentSession, revision }))) {
          const updated = this.#state.session
          this.#state.assertRevision(revision)
          if (!updated || updated.refreshToken === refreshToken) throw staleSessionError
          return updated
        }
        this.#publishSessionInvalidationFromError(error)
      }
      throw error
    }
    this.#state.assertRevision(revision)
    const next = { session, revision, expectedRefreshToken: refreshToken }
    this.#pendingRefresh = next
    return this.#commitRefresh(next)
  }

  async #commitRefresh(pending: PendingSessionRefresh): Promise<CloudPasswordSession> {
    try {
      const session = await this.#storeSession(
        pending.session,
        pending.revision,
        pending.expectedRefreshToken
      )
      if (this.#pendingRefresh === pending) this.#pendingRefresh = null
      return session
    } catch (error) {
      // 文件占用等存储失败保留已轮换结果；退出/换号或CAS目标消失后绝不补写旧凭据。
      if (
        this.#pendingRefresh === pending &&
        (this.#state.revision !== pending.revision ||
          (error instanceof AppError && ['STALE_SESSION', 'AUTH'].includes(error.code)))
      )
        this.#pendingRefresh = null
      throw error
    }
  }

  async #storeNewSession(session: CloudPasswordSession): Promise<void> {
    this.#pendingRefresh = null
    // 新登录可能替换当前账号；先锁住旧能力，使旧 Hook/agent lease 永远不能被新会话复活。
    this.#endAccountSession()
    this.#publishSnapshot(null)
    const revision = this.#state.beginLogin()
    await this.#state.mutateStored(async () => {
      this.#state.assertRevision(revision)
      // 登录身份变更时同时清除旧离线授权，防止同机切换账号后复用旧快照。
      await this.#tokens.clear()
      this.#state.assertRevision(revision)
      await this.#tokens.save(session)
      this.#state.assertRevision(revision)
      this.#state.storedLoadAllowed = true
      this.#state.session = session
    })
  }

  async #storeSession(
    session: CloudPasswordSession,
    revision: number,
    expectedRefreshToken: string
  ): Promise<CloudPasswordSession> {
    let resolvedSession = session
    await this.#state.mutateStored(async () => {
      this.#state.assertRevision(revision)
      if (!(await this.#tokens.saveIfCurrent(session, expectedRefreshToken))) {
        const current = await this.#tokens.load()
        if (!current) throw new AppError('STALE_SESSION', '登录状态已被更新。')
        resolvedSession = current
      }
      this.#state.assertRevision(revision)
      this.#state.storedLoadAllowed = true
    })
    await this.#adoptStoredSession(resolvedSession, revision)
    return resolvedSession
  }

  async #adoptStoredSession(session: CloudPasswordSession, revision: number): Promise<void> {
    this.#state.assertRevision(revision)
    const pending = this.#pendingRefresh
    if (
      pending &&
      (pending.revision !== revision ||
        pending.expectedRefreshToken !== session.refreshToken ||
        pending.session.account.id !== session.account.id ||
        pending.session.sessionFamilyId !== session.sessionFamilyId)
    )
      this.#pendingRefresh = null
    const previous = this.#state.session
    const isIdentityChanged = Boolean(
      previous &&
        (previous.account.id !== session.account.id ||
          previous.sessionFamilyId !== session.sessionFamilyId)
    )
    const acceptedRevision = isIdentityChanged ? this.#state.beginLogin() : revision
    this.#state.session = session
    if (isIdentityChanged) {
      // 共享存储换号或建立新登录代次时，旧任务不能继续持有新身份下的能力。
      this.#endAccountSession()
      this.#publishSnapshot(null)
    }
    await this.#sessionAccess.waitForTransition()
    this.#state.assertRevision(acceptedRevision)
    if (isIdentityChanged)
      throw userFacingError('STALE_SESSION', '共享登录身份已更新，旧账户请求已失效。', {
        key: 'errors.account.sessionChanged',
      })
  }

  #applySnapshot(snapshot: CloudAccountSnapshot, revision: number, sessionFamilyId: string): void {
    this.#state.assertRevision(revision)
    this.#snapshotSessionFamilyId = sessionFamilyId
    this.#accountMarket = snapshot.account.market
    this.#sessionAccess.setAuthenticated(true)
    this.#publishSnapshot(snapshot)
  }

  #publishSnapshot(snapshot: Nullable<CloudAccountSnapshot>): void {
    const previous = this.#publishedSnapshot
    this.#publishedSnapshot = snapshot
    if (snapshot && previous && areCloudAccountSnapshotsEqual(previous, snapshot)) return
    this.#onAccountSnapshot(snapshot)
  }

  async #signOutIfCurrent(lease: CloudAccountSessionLease): Promise<boolean> {
    const pending = this.#pendingRefresh
    if (
      pending?.revision === lease.revision &&
      pending.expectedRefreshToken === lease.session.refreshToken
    )
      await this.#commitRefresh(pending)
    const storedSession = await this.#tokens.load()
    // 等共享存储时本实例也可能已退出或换号，旧读取不能重新装回凭据。
    try {
      this.#state.assertLease(lease)
      if (
        storedSession &&
        (storedSession.account.id !== lease.session.account.id ||
          storedSession.sessionFamilyId !== lease.session.sessionFamilyId ||
          storedSession.accessToken !== lease.session.accessToken ||
          storedSession.refreshToken !== lease.session.refreshToken)
      ) {
        await this.#adoptStoredSession(storedSession, lease.revision)
        return false
      }
      let releaseSharedSession = await this.#state.mutateStored(async () => {
        this.#state.assertLease(lease)
        return this.#tokens.clear(lease.session)
      })
      this.#state.assertLease(lease)
      if (isNull(releaseSharedSession)) {
        const current = await this.#tokens.load()
        this.#state.assertLease(lease)
        if (current) {
          await this.#adoptStoredSession(current, lease.revision)
          return false
        }
        // 其他实例已退出共享会话，本地旧能力也要关闭；无需再注销服务端会话。
        releaseSharedSession = false
      }
      // 共享凭据确实被清除后才关闭本实例，竞争失败不能撤销已续期会话的能力。
      this.#state.beginLogout()
      this.#endAccountSession()
      this.#publishSnapshot(null)
      await this.#sessionAccess.waitForTransition()
      if (releaseSharedSession) await this.#releaseOfflineSeat(lease.session)
      return true
    } catch (error) {
      if (error instanceof AppError && error.code === 'STALE_SESSION') return false
      throw error
    }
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

  async #releaseOfflineSeat(session: CloudPasswordSession): Promise<void> {
    let deviceId: string
    try {
      deviceId = await this.#tokens.getDeviceId()
    } catch (error) {
      Log.tag('cloud-account').warn('读取设备身份失败，本机登录状态已清除', error)
      return
    }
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
      await this.#runAcrossEndpoints(
        (baseUrl) => this.#http.postJson<T>(`${baseUrl}${path}`, options),
        options.signal
      )
    ).value
  }

  async #requestJsonAcrossEndpoints<T>(
    path: string,
    options: Omit<JsonRequestOptions, 'url'>
  ): Promise<{ readonly value: T; readonly baseUrl: string }> {
    return this.#runAcrossEndpoints(
      (baseUrl) => this.#http.requestJson<T>({ ...options, url: `${baseUrl}${path}` }),
      options.signal
    )
  }

  async #runAcrossEndpoints<T>(
    operation: (baseUrl: string) => Promise<T>,
    signal?: AbortSignal
  ): Promise<{ readonly value: T; readonly baseUrl: string }> {
    const candidates = await this.#endpoints.candidates()
    signal?.throwIfAborted()
    let lastError: unknown
    for (const baseUrl of candidates) {
      try {
        const value = await operation(baseUrl)
        signal?.throwIfAborted()
        this.#endpoints.markHealthy(baseUrl)
        return { value, baseUrl }
      } catch (error) {
        signal?.throwIfAborted()
        lastError = error
        if (!isOfflineFallbackError(error)) throw error
      }
    }
    throw lastError ?? new AppError('NETWORK', 'VelarOS Cloud 暂时不可用。')
  }

  #suspendCloudAccess(): void {
    this.#accountMarket = undefined
    this.#sessionAccess.setAuthenticated(false)
    this.#publishSnapshot(null)
  }

  #publishSessionInvalidationFromError(error: AppError): void {
    if (error.code === 'DEVICE_REVOKED') this.#markSessionInvalidated('device-revoked')
    if (error.code === 'SESSION_REPLACED') this.#markSessionInvalidated('session-replaced')
  }

  #markSessionInvalidated(reason: CloudAccountSessionInvalidatedReason): void {
    this.#state.pendingInvalidation = reason
    for (const listener of this.#sessionInvalidatedListeners) {
      try {
        listener({ reason })
      } catch (error) {
        Log.tag('cloud-account').warn('广播账号会话失效事件失败', error)
      }
    }
  }

  public flushProductAnalytics(force?: boolean): Promise<void> {
    return this.#analytics.flush(force)
  }

  public recordProductAnalyticsConsent(
    decision: 'allowed' | 'declined',
    signal?: AbortSignal
  ): Promise<void> {
    return this.#analytics.recordConsent(decision, signal)
  }
}
