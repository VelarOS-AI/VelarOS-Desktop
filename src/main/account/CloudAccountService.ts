import { AppError } from '@velaros/core/error'
import type {
  CloudAccountBenefitsSnapshot,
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

import type { HttpClient } from '../storage/core/HttpClient'

const RefreshBeforeExpiryMs = 60_000
const GoogleSignInWaitMaxMs = 3 * 60_000
const ModelPricingClientCacheMs = 15 * 60_000

interface CloudAccountSessionStore {
  load(): Promise<Nullable<CloudPasswordSession>>
  save(session: CloudPasswordSession): Promise<void>
  clear(): Promise<void>
}

type CloudAccountHttpClient = Pick<HttpClient, 'postJson' | 'requestJson'>

export class CloudAccountService {
  readonly #baseUrl: string
  readonly #http: CloudAccountHttpClient
  readonly #tokens: CloudAccountSessionStore
  readonly #openExternal: (url: string) => Promise<void>
  readonly #fetch: typeof fetch
  readonly #onFeatureAccess: (features: Nullable<CloudSoftwareFeatureAccessSnapshot>) => void
  #session: Nullable<CloudPasswordSession> = null
  #googleSignIn: Nullable<Promise<CloudAccountSnapshot>> = null
  #modelPricingCache: Nullable<{
    catalog: ModelPricingCatalog
    expiresAt: number
  }> = null

  constructor(
    baseUrl: string,
    http: CloudAccountHttpClient,
    tokens: CloudAccountSessionStore,
    openExternal: (url: string) => Promise<void>,
    fetchImpl: typeof fetch = fetch,
    onFeatureAccess: (features: Nullable<CloudSoftwareFeatureAccessSnapshot>) => void = () =>
      undefined
  ) {
    this.#baseUrl = baseUrl.trim().replace(/\/$/, '')
    this.#http = http
    this.#tokens = tokens
    this.#openExternal = openExternal
    this.#fetch = fetchImpl
    this.#onFeatureAccess = onFeatureAccess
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
    await this.#storeSession(session)
    return this.getSnapshot()
  }

  public async signOut(): Promise<void> {
    this.#session = null
    this.#onFeatureAccess(null)
    await this.#tokens.clear()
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
      const snapshot = await this.#authorizedJson<CloudAccountSnapshot>('/v1/account/usage')
      this.#onFeatureAccess(snapshot.features)
      return snapshot
    } catch (error) {
      this.#onFeatureAccess(null)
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

  public async redeemCode(code: string): Promise<CloudRedeemCodeResult> {
    return this.#authorizedJson<CloudRedeemCodeResult>('/v1/account/redeem', {
      method: 'POST',
      body: { code },
    })
  }

  public async submitFeedback(input: CloudFeedbackSubmission): Promise<{ id: string }> {
    const session = await this.#requireSession()
    const form = new FormData()
    form.set('message', input.message)
    if (input.appVersion) form.set('appVersion', input.appVersion)
    if (input.platform) form.set('platform', input.platform)
    for (const image of input.images) {
      form.append('images', new Blob([image.bytes], { type: image.mediaType }), image.name)
    }
    const response = await fetch(`${this.#baseUrl}/v1/feedback`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.accessToken}` },
      body: form,
    })
    if (!response.ok) {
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

    const session = await this.#requireSession()
    const headers = new Headers(input instanceof Request ? input.headers : undefined)
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value))
    headers.set('Authorization', `Bearer ${session.accessToken}`)
    if (!headers.has('Idempotency-Key')) headers.set('Idempotency-Key', crypto.randomUUID())
    return this.#fetch(input, { ...init, headers })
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

    const session = await this.#requireSession()
    const headers = new Headers(init?.headers)
    headers.set('Authorization', `Bearer ${session.accessToken}`)
    return this.#fetch(target, { ...init, headers })
  }

  async #authorizedJson<T>(
    path: string,
    options: { method?: 'GET' | 'POST'; body?: unknown } = {}
  ): Promise<T> {
    const session = await this.#requireSession()
    return this.#http.requestJson<T>({
      url: `${this.#baseUrl}${path}`,
      method: options.method ?? 'GET',
      headers: { Authorization: `Bearer ${session.accessToken}` },
      body: options.body,
      errorContext: 'VelarOS 账户服务',
    })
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
      await this.#storeSession(result.session)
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

  async #requireSession(): Promise<CloudPasswordSession> {
    this.#requireConfigured()
    const session = this.#session ?? (await this.#tokens.load())
    if (!session) throw new AppError('AUTH', '请先登录 VelarOS。')
    this.#session = session
    if (Date.parse(session.refreshExpiresAt) <= Date.now()) {
      await this.signOut()
      throw new AppError('AUTH', '登录状态已过期，请重新登录。')
    }
    if (Date.parse(session.accessExpiresAt) - Date.now() <= RefreshBeforeExpiryMs)
      return this.#refresh(session.refreshToken)
    return session
  }

  async #refresh(refreshToken: string): Promise<CloudPasswordSession> {
    try {
      const session = await this.#http.postJson<CloudPasswordSession>(
        `${this.#baseUrl}/v1/auth/session/refresh`,
        {
          body: { refreshToken },
          errorContext: 'VelarOS 登录续期',
        }
      )
      await this.#storeSession(session)
      return session
    } catch (error) {
      await this.signOut()
      throw error
    }
  }

  async #storeSession(session: CloudPasswordSession): Promise<void> {
    await this.#tokens.save(session)
    this.#session = session
  }

  #requireConfigured(): void {
    if (!this.#baseUrl) {
      throw new AppError('UNAVAILABLE', 'VelarOS Cloud 地址尚未配置。')
    }
  }
}
