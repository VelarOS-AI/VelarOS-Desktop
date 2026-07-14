import { AppError } from '@velaros/core/error'
import type {
  CloudAccountBenefitsSnapshot,
  CloudAccountPageTarget,
  CloudAccountRuntimeResponse,
  CloudAccountSnapshot,
  CloudFeedbackSubmission,
  CloudGoogleDesktopSession,
  CloudGoogleDesktopStart,
  CloudManagedModelConfig,
  CloudManagedModelTier,
  CloudModelBillingQuery,
  CloudModelBillingSummary,
  CloudPasswordSession,
  CloudRedeemCodeResult,
  CloudSoftwareFeatureAccessSnapshot,
  CloudSupportChatRequest,
  CloudSupportChatResponse,
  CloudWebsitePageTarget,
  ModelPricingCatalog,
} from '@velaros/core/types'
import { TimerScope } from '@velaros/core/utils/TimerScope'

import type { HttpClient } from '../storage/core/HttpClient'

import type { CloudSessionAccess } from './CloudSessionAccess'
import { cloudSessionAccess } from './CloudSessionAccess'

const RefreshBeforeExpiryMs = 60_000
const GoogleSignInWaitMaxMs = 3 * 60_000
const ModelPricingClientCacheMs = 15 * 60_000

interface CloudAccountSessionStore {
  load(): Promise<Nullable<CloudPasswordSession>>
  save(session: CloudPasswordSession): Promise<void>
  clear(): Promise<void>
}

export interface CloudAccountRuntimeLeaseStore {
  saveOnline(response: CloudAccountRuntimeResponse, session: CloudPasswordSession): Promise<void>
  loadUsable(session: CloudPasswordSession): Promise<Nullable<CloudAccountSnapshot>>
  clear(): Promise<void>
}

interface CloudAccountSessionLease {
  readonly session: CloudPasswordSession
  readonly revision: number
}

interface AuthorizedJsonOptions<T> {
  readonly method?: 'GET' | 'POST' | 'PATCH'
  readonly body?: unknown
  readonly onSuccess?: (value: T) => void
}

type CloudAccountHttpClient = Pick<HttpClient, 'postJson' | 'requestJson'>

const WebsitePagePaths: Readonly<Record<CloudWebsitePageTarget, string>> = {
  register: '/register',
  pricing: '/pricing',
}

export class CloudAccountService {
  readonly #baseUrl: string
  readonly #websiteOrigin: string
  readonly #http: CloudAccountHttpClient
  readonly #tokens: CloudAccountSessionStore
  readonly #openExternal: (url: string) => Promise<void>
  readonly #fetch: typeof fetch
  readonly #onFeatureAccess: (features: Nullable<CloudSoftwareFeatureAccessSnapshot>) => void
  readonly #sessionAccess: CloudSessionAccess
  readonly #runtimeLeases?: CloudAccountRuntimeLeaseStore
  #session: Nullable<CloudPasswordSession> = null
  #sessionRevision = 0
  #sessionMutationTail: Promise<void> = Promise.resolve()
  #sessionRefresh: Nullable<Promise<CloudPasswordSession>> = null
  #storedSessionLoadAllowed = true
  #googleSignIn: Nullable<Promise<CloudAccountSnapshot>> = null
  #accountLinks: Nullable<CloudAccountSnapshot['links']> = null
  #modelPricingCache: Nullable<{
    catalog: ModelPricingCatalog
    expiresAt: number
  }> = null

  constructor(
    baseUrl: string,
    websiteOrigin: string,
    http: CloudAccountHttpClient,
    tokens: CloudAccountSessionStore,
    openExternal: (url: string) => Promise<void>,
    fetchImpl: typeof fetch = fetch,
    onFeatureAccess: (features: Nullable<CloudSoftwareFeatureAccessSnapshot>) => void = () =>
      undefined,
    sessionAccess: CloudSessionAccess = cloudSessionAccess,
    runtimeLeases?: CloudAccountRuntimeLeaseStore
  ) {
    this.#baseUrl = baseUrl.trim().replace(/\/$/, '')
    this.#websiteOrigin = this.#normalizeWebsiteOrigin(websiteOrigin)
    this.#http = http
    this.#tokens = tokens
    this.#openExternal = openExternal
    this.#fetch = fetchImpl
    this.#onFeatureAccess = onFeatureAccess
    this.#sessionAccess = sessionAccess
    this.#runtimeLeases = runtimeLeases
  }

  public async signIn(email: string, password: string): Promise<CloudAccountSnapshot> {
    this.#requireConfigured()
    const session = await this.#http.postJson<CloudPasswordSession>(
      `${this.#baseUrl}/v1/auth/password/session`,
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
    this.#accountLinks = null
    await Promise.all([
      this.#mutateStoredSession(() => this.#tokens.clear()),
      this.#runtimeLeases?.clear(),
    ])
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
    try {
      const response =
        await this.#authorizedJson<CloudAccountRuntimeResponse>('/v1/account/runtime')
      const session = this.#session
      if (!session) throw new AppError('STALE_SESSION', 'Cloud 账户会话已被替换。')
      await this.#runtimeLeases?.saveOnline(response, session)
      this.#applySnapshot(response.snapshot)
      return response.snapshot
    } catch (error) {
      const canUseOfflineLease =
        error instanceof AppError && (error.code === 'NETWORK' || error.code === 'TIMEOUT')
      const session = this.#session
      const snapshot =
        canUseOfflineLease && session ? await this.#runtimeLeases?.loadUsable(session) : null
      if (snapshot) {
        this.#applySnapshot(snapshot)
        return snapshot
      }
      this.#sessionAccess.setAuthenticated(false)
      this.#onFeatureAccess(null)
      this.#accountLinks = null
      throw error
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
      const catalog = await this.#http.requestJson<ModelPricingCatalog>({
        url: `${this.#baseUrl}/v1/model-pricing`,
        method: 'GET',
        errorContext: 'VelarOS 模型价格目录',
      })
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

  public async updateManagedModelTier(
    tier: CloudManagedModelTier
  ): Promise<CloudManagedModelConfig> {
    return this.#authorizedJson<CloudManagedModelConfig>('/v1/model/config', {
      method: 'PATCH',
      body: { tier },
    })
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
    const response = await fetch(`${this.#baseUrl}/v1/feedback`, {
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

  /** 只按 renderer IPC 传入的封闭枚举打开官网公共页面。 */
  public async openWebsitePage(target: CloudWebsitePageTarget): Promise<void> {
    const url = new URL(WebsitePagePaths[target], `${this.#websiteOrigin}/`)
    await this.#openExternal(url.toString())
  }

  /**
   * 从已认证的 Cloud 快照打开账户链接。
   * renderer 不传 URL；main 使用前按当前官网配置精确校验 origin。
   */
  public async openAccountPage(target: CloudAccountPageTarget): Promise<void> {
    if (!this.#accountLinks) await this.getSnapshot()
    const value = this.#accountLinks?.[target]
    if (!value) throw new AppError('INVARIANT', 'VelarOS 账户链接暂不可用。')
    const url = this.#requireTrustedWebsiteUrl(value)
    await this.#openExternal(url.toString())
  }

  public getPluginArtifactBaseUrl(): string {
    this.#requireConfigured()
    return `${this.#baseUrl}/v1/plugins/`
  }

  public getManagedModelBaseUrl(): string {
    this.#requireConfigured()
    return `${this.#baseUrl}/v1/model`
  }

  public async fetchManagedModel(
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> {
    const target = new URL(input instanceof Request ? input.url : input.toString())
    const modelBase = new URL(`${this.getManagedModelBaseUrl()}/`)
    if (target.origin !== modelBase.origin || !target.pathname.startsWith(modelBase.pathname)) {
      throw new AppError('SECURITY', 'Velar 模型请求地址不受信任。')
    }

    const lease = await this.#requireSession()
    const headers = new Headers(input instanceof Request ? input.headers : undefined)
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value))
    headers.set('Authorization', `Bearer ${lease.session.accessToken}`)
    if (!headers.has('Idempotency-Key')) headers.set('Idempotency-Key', crypto.randomUUID())
    const response = await this.#fetch(input, { ...init, headers })
    if (response.status === 401) await this.#signOutIfCurrent(lease)
    return response
  }

  public async fetchPluginResource(
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> {
    const target = new URL(input instanceof Request ? input.url : input.toString())
    const pluginBase = new URL(this.getPluginArtifactBaseUrl())
    if (target.origin !== pluginBase.origin || !target.pathname.startsWith(pluginBase.pathname)) {
      throw new AppError('SECURITY', '插件下载地址不受信任。')
    }

    const lease = await this.#requireSession()
    const headers = new Headers(init?.headers)
    headers.set('Authorization', `Bearer ${lease.session.accessToken}`)
    const response = await this.#fetch(target, { ...init, headers })
    if (response.status === 401) await this.#signOutIfCurrent(lease)
    return response
  }

  async #authorizedJson<T>(path: string, options: AuthorizedJsonOptions<T> = {}): Promise<T> {
    const lease = await this.#requireSession()
    try {
      const result = await this.#http.requestJson<T>({
        url: `${this.#baseUrl}${path}`,
        method: options.method ?? 'GET',
        headers: { Authorization: `Bearer ${lease.session.accessToken}` },
        body: options.body,
        errorContext: 'VelarOS 账户服务',
      })
      this.#assertCurrentSessionLease(lease)
      options.onSuccess?.(result)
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
    const started = await this.#http.postJson<CloudGoogleDesktopStart>(
      `${this.#baseUrl}/v1/auth/google/desktop/start`,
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
      const result = await this.#http.postJson<CloudGoogleDesktopSession>(
        `${this.#baseUrl}/v1/auth/google/desktop/session`,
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

  #requireTrustedWebsiteUrl(value: string): URL {
    let url: URL
    try {
      url = new URL(value)
    } catch (error) {
      throw new AppError('SECURITY', 'VelarOS 账户链接无效。', error)
    }
    if (url.username || url.password || url.origin !== this.#websiteOrigin) {
      throw new AppError('SECURITY', 'VelarOS 账户链接不受信任。')
    }
    return url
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
      session = await this.#http.postJson<CloudPasswordSession>(
        `${this.#baseUrl}/v1/auth/session/refresh`,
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
    await this.#runtimeLeases?.clear()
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

  #applySnapshot(snapshot: CloudAccountSnapshot): void {
    this.#accountLinks = snapshot.links
    this.#sessionAccess.setAuthenticated(true)
    this.#onFeatureAccess(snapshot.features)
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
    if (!this.#baseUrl) {
      throw new AppError('UNAVAILABLE', 'VelarOS Cloud 地址尚未配置。')
    }
  }
}
