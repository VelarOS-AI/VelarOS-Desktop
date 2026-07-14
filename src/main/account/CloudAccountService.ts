import { AppError } from '@velaros/core/error'
import type {
  CloudAccountBenefitsSnapshot,
  CloudAccountRuntimeResponse,
  CloudAccountSnapshot,
  CloudFeedbackSubmission,
  CloudGoogleDesktopSession,
  CloudGoogleDesktopStart,
  CloudModelBillingQuery,
  CloudModelBillingSummary,
  CloudPasswordSession,
  CloudRedeemCodeResult,
  CloudSoftwareFeatureAccessSnapshot,
  CloudSupportChatRequest,
  CloudSupportChatResponse,
  ModelPricingCatalog,
} from '@velaros/core/types'
import { TimerScope } from '@velaros/core/utils/TimerScope'

import type { HttpClient, JsonRequestOptions } from '../storage/core/HttpClient'

import { type CloudEndpointProvider, StaticCloudEndpointProvider } from './CloudEndpointResolver'
import {
  acceptOnlineAccountRuntime,
  type CloudOfflineRuntimeCache,
  resolveOfflineAccountSnapshot,
} from './CloudOfflineRuntime'
import type { CloudSessionAccess } from './CloudSessionAccess'
import { cloudSessionAccess } from './CloudSessionAccess'

const RefreshBeforeExpiryMs = 60_000
const GoogleSignInWaitMaxMs = 3 * 60_000
const ModelPricingClientCacheMs = 15 * 60_000

interface CloudAccountSessionStore {
  load(): Promise<Nullable<CloudPasswordSession>>
  save(session: CloudPasswordSession): Promise<void>
  clear(): Promise<void>
  loadOfflineRuntime?(): Promise<Nullable<CloudOfflineRuntimeCache>>
  saveOfflineRuntime?(runtime: CloudOfflineRuntimeCache): Promise<void>
  consumeOfflineActiveSeconds?(seconds: number): Promise<void>
}

interface CloudAccountSessionLease {
  readonly session: CloudPasswordSession
  readonly revision: number
}

interface AuthorizedJsonOptions<T> {
  readonly method?: 'GET' | 'POST'
  readonly body?: unknown
  readonly onSuccess?: (value: T) => void
}

type CloudAccountHttpClient = Pick<HttpClient, 'postJson' | 'requestJson'>

export class CloudAccountService {
  readonly #endpoints: CloudEndpointProvider
  readonly #http: CloudAccountHttpClient
  readonly #tokens: CloudAccountSessionStore
  readonly #openExternal: (url: string) => Promise<void>
  readonly #fetch: typeof fetch
  readonly #onFeatureAccess: (features: Nullable<CloudSoftwareFeatureAccessSnapshot>) => void
  readonly #sessionAccess: CloudSessionAccess
  readonly #isActivelyUsed: () => boolean
  #session: Nullable<CloudPasswordSession> = null
  #sessionRevision = 0
  #sessionMutationTail: Promise<void> = Promise.resolve()
  #sessionRefresh: Nullable<Promise<CloudPasswordSession>> = null
  #storedSessionLoadAllowed = true
  #googleSignIn: Nullable<Promise<CloudAccountSnapshot>> = null
  #modelPricingCache: Nullable<{
    catalog: ModelPricingCatalog
    expiresAt: number
  }> = null
  #lastActiveSampleAt = Date.now()

  constructor(
    endpoint: string | CloudEndpointProvider,
    http: CloudAccountHttpClient,
    tokens: CloudAccountSessionStore,
    openExternal: (url: string) => Promise<void>,
    fetchImpl: typeof fetch = fetch,
    onFeatureAccess: (features: Nullable<CloudSoftwareFeatureAccessSnapshot>) => void = () =>
      undefined,
    sessionAccess: CloudSessionAccess = cloudSessionAccess,
    isActivelyUsed: () => boolean = () => true
  ) {
    this.#endpoints =
      typeof endpoint === 'string' ? new StaticCloudEndpointProvider(endpoint) : endpoint
    this.#http = http
    this.#tokens = tokens
    this.#openExternal = openExternal
    this.#fetch = fetchImpl
    this.#onFeatureAccess = onFeatureAccess
    this.#sessionAccess = sessionAccess
    this.#isActivelyUsed = isActivelyUsed
  }

  public async signIn(email: string, password: string): Promise<CloudAccountSnapshot> {
    this.#requireConfigured()
    const session = await this.#postJsonAcrossEndpoints<CloudPasswordSession>(
      '/v1/auth/password/session',
      {
        body: { email, password },
        errorContext: 'VelarOS 登录',
      }
    )
    await this.#storeNewSession(session)
    return this.getSnapshot()
  }

  public async signOut(): Promise<void> {
    this.#sessionRevision += 1
    this.#session = null
    this.#storedSessionLoadAllowed = false
    this.#sessionAccess.setAuthenticated(false)
    this.#onFeatureAccess(null)
    await this.#mutateStoredSession(() => this.#tokens.clear())
  }

  public signInWithGoogle(): Promise<CloudAccountSnapshot> {
    if (this.#googleSignIn) return this.#googleSignIn
    const operation = this.#performGoogleSignIn().finally(() => {
      this.#googleSignIn = null
    })
    this.#googleSignIn = operation
    return operation
  }

  public async getSnapshot(): Promise<CloudAccountSnapshot> {
    if (!this.#tokens.loadOfflineRuntime || !this.#tokens.saveOfflineRuntime)
      return this.#authorizedJson<CloudAccountSnapshot>('/v1/account/usage', {
        onSuccess: (snapshot) => {
          this.#sessionAccess.setAuthenticated(true)
          this.#onFeatureAccess(snapshot.features)
        },
      })

    await this.#recordActiveUse()
    try {
      const online =
        await this.#authorizedJsonWithEndpoint<CloudAccountRuntimeResponse>('/v1/account/runtime')
      const previous = await this.#tokens.loadOfflineRuntime()
      const cache = acceptOnlineAccountRuntime(
        online.value,
        online.baseUrl,
        previous,
        new Date(),
        this.#endpoints.expectedDataSourceId(online.baseUrl)
      )
      await this.#tokens.saveOfflineRuntime(cache)
      const snapshot: CloudAccountSnapshot = {
        ...online.value.snapshot,
        runtime: { connection: 'online', endpoint: online.baseUrl },
      }
      this.#sessionAccess.setAuthenticated(true)
      this.#onFeatureAccess(snapshot.features)
      return snapshot
    } catch (error) {
      if (!this.#isOfflineFallbackError(error)) {
        if (error instanceof AppError && error.code === 'SECURITY') this.#suspendCloudAccess()
        throw error
      }
      const cache = await this.#tokens.loadOfflineRuntime()
      if (!cache) {
        this.#suspendCloudAccess()
        throw error
      }
      let snapshot: CloudAccountSnapshot
      try {
        snapshot = resolveOfflineAccountSnapshot(cache)
      } catch (offlineError) {
        this.#suspendCloudAccess()
        throw offlineError
      }
      this.#sessionAccess.setAuthenticated(true)
      this.#onFeatureAccess(snapshot.features)
      return snapshot
    }
  }

  public async getBenefits(): Promise<CloudAccountBenefitsSnapshot> {
    return this.#authorizedJson<CloudAccountBenefitsSnapshot>('/v1/account/benefits')
  }

  public async getModelPricing(): Promise<ModelPricingCatalog> {
    this.#requireConfigured()
    if (this.#modelPricingCache && this.#modelPricingCache.expiresAt > Date.now())
      return this.#modelPricingCache.catalog

    try {
      const { value: catalog } = await this.#requestJsonAcrossEndpoints<ModelPricingCatalog>(
        '/v1/model-pricing',
        { method: 'GET', errorContext: 'VelarOS 模型价格目录' }
      )
      const serverExpiry = Date.parse(catalog.expiresAt)
      this.#modelPricingCache = {
        catalog,
        expiresAt: Math.min(
          Number.isFinite(serverExpiry) ? serverExpiry : Number.POSITIVE_INFINITY,
          Date.now() + ModelPricingClientCacheMs
        ),
      }
      return catalog
    } catch (error) {
      if (this.#modelPricingCache) return this.#modelPricingCache.catalog
      throw error
    }
  }

  public async getModelBilling(
    query: CloudModelBillingQuery = {}
  ): Promise<CloudModelBillingSummary> {
    const search = new URLSearchParams()
    if (query.provider) search.set('provider', query.provider)
    if (query.cursor) search.set('cursor', query.cursor)
    if (query.limit) search.set('limit', String(query.limit))
    const suffix = search.size > 0 ? `?${search.toString()}` : ''
    return this.#authorizedJson<CloudModelBillingSummary>(`/v1/model/billing${suffix}`)
  }

  public async redeemCode(code: string): Promise<CloudRedeemCodeResult> {
    return this.#authorizedJson<CloudRedeemCodeResult>('/v1/account/redeem', {
      method: 'POST',
      body: { code },
    })
  }

  public async submitFeedback(input: CloudFeedbackSubmission): Promise<{ id: string }> {
    const lease = await this.#requireSession()
    const form = new FormData()
    form.set('message', input.message)
    if (input.appVersion) form.set('appVersion', input.appVersion)
    if (input.platform) form.set('platform', input.platform)
    for (const image of input.images) {
      form.append('images', new Blob([image.bytes], { type: image.mediaType }), image.name)
    }
    const response = await fetch(`${this.#endpoints.currentBaseUrl()}/v1/feedback`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${lease.session.accessToken}` },
      body: form,
    })
    if (!response.ok) {
      if (response.status === 401) {
        if (!(await this.#signOutIfCurrent(lease))) {
          throw new AppError('STALE_SESSION', '账户请求使用的登录状态已被替换。')
        }
        throw new AppError('AUTH', '当前账号已在另一台设备登录，请重新登录。')
      }
      throw new AppError('NETWORK', `反馈提交失败：${response.status}`)
    }
    return (await response.json()) as { id: string }
  }

  public async askSupport(input: CloudSupportChatRequest): Promise<CloudSupportChatResponse> {
    return this.#authorizedJson<CloudSupportChatResponse>('/v1/support/chat', {
      method: 'POST',
      body: input,
    })
  }

  public getPluginArtifactBaseUrl(): string {
    this.#requireConfigured()
    return `${this.#endpoints.currentBaseUrl()}/v1/plugins/`
  }

  public getManagedModelBaseUrl(): string {
    this.#requireConfigured()
    return `${this.#endpoints.currentBaseUrl()}/v1/model`
  }

  public async fetchManagedModel(
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> {
    const target = new URL(input instanceof Request ? input.url : input.toString())
    const candidates = await this.#endpoints.candidates()
    const trustedBase = candidates
      .map((baseUrl) => new URL(`${baseUrl}/v1/model/`))
      .find(
        (baseUrl) =>
          target.origin === baseUrl.origin && target.pathname.startsWith(baseUrl.pathname)
      )
    if (!trustedBase) {
      throw new AppError('SECURITY', 'Velar 模型请求地址不受信任。')
    }
    const activeBase = new URL(`${this.getManagedModelBaseUrl()}/`)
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
    if (response.status === 401) await this.#signOutIfCurrent(lease)
    return response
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
    if (response.status === 401) await this.#signOutIfCurrent(lease)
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
        headers: { Authorization: `Bearer ${lease.session.accessToken}` },
        body: options.body,
        errorContext: 'VelarOS 账户服务',
      })
      this.#assertCurrentSessionLease(lease)
      options.onSuccess?.(result.value)
      return result
    } catch (error) {
      if (error instanceof AppError && error.code === 'AUTH') {
        if (!(await this.#signOutIfCurrent(lease))) {
          throw new AppError('STALE_SESSION', '账户请求使用的登录状态已被替换。', error)
        }
      }
      throw error
    }
  }

  async #performGoogleSignIn(): Promise<CloudAccountSnapshot> {
    this.#requireConfigured()
    const started = await this.#postJsonAcrossEndpoints<CloudGoogleDesktopStart>(
      '/v1/auth/google/desktop/start',
      { errorContext: 'Google 登录' }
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
          body: {
            attemptId: started.attemptId,
            exchangeToken: started.exchangeToken,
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

  async #requireSession(): Promise<CloudAccountSessionLease> {
    this.#requireConfigured()
    await this.#sessionMutationTail
    const revision = this.#sessionRevision
    const session =
      this.#session ?? (this.#storedSessionLoadAllowed ? await this.#tokens.load() : null)
    if (revision !== this.#sessionRevision) return this.#requireSession()
    if (!session) throw new AppError('AUTH', '请先登录 VelarOS。')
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
      if (error instanceof AppError && error.code === 'AUTH') {
        const currentSession = this.#session
        if (revision !== this.#sessionRevision || currentSession?.refreshToken !== refreshToken) {
          throw new AppError('STALE_SESSION', '会话续期请求使用的登录状态已被替换。', error)
        }
        await this.signOut()
      }
      throw error
    }
    await this.#storeSession(session, revision)
    return session
  }

  async #storeNewSession(session: CloudPasswordSession): Promise<void> {
    // 新登录可能替换当前账号；先锁住旧能力，使旧 Hook/agent lease 永远不能被新会话复活。
    this.#sessionAccess.setAuthenticated(false)
    const revision = ++this.#sessionRevision
    await this.#storeSession(session, revision)
  }

  async #storeSession(session: CloudPasswordSession, revision: number): Promise<void> {
    await this.#mutateStoredSession(async () => {
      this.#assertCurrentSessionRevision(revision)
      await this.#tokens.save(session)
      this.#assertCurrentSessionRevision(revision)
      this.#storedSessionLoadAllowed = true
      this.#session = session
    })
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
    try {
      this.#assertCurrentSessionLease(lease)
    } catch (error) {
      if (error instanceof AppError && error.code === 'STALE_SESSION') return false
      throw error
    }
    await this.signOut()
    return true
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
    this.#sessionAccess.setAuthenticated(false)
    this.#onFeatureAccess(null)
  }

  async #recordActiveUse(): Promise<void> {
    const now = Date.now()
    const elapsedSeconds = Math.min(90, Math.max(0, (now - this.#lastActiveSampleAt) / 1_000))
    this.#lastActiveSampleAt = now
    if (!this.#isActivelyUsed() || !this.#tokens.consumeOfflineActiveSeconds) return
    await this.#tokens.consumeOfflineActiveSeconds(elapsedSeconds)
  }
}
