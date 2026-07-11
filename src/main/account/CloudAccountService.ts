import { AppError } from '@velaros/core/error'
import type {
  CloudAccountBenefitsSnapshot,
  CloudAccountSnapshot,
  CloudFeedbackSubmission,
  CloudPasswordSession,
  CloudRedeemCodeResult,
} from '@velaros/core/types'

import type { HttpClient } from '../storage/core/HttpClient'

const RefreshBeforeExpiryMs = 60_000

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
  #session: Nullable<CloudPasswordSession> = null

  constructor(baseUrl: string, http: CloudAccountHttpClient, tokens: CloudAccountSessionStore) {
    this.#baseUrl = baseUrl.trim().replace(/\/$/, '')
    this.#http = http
    this.#tokens = tokens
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
    await this.#tokens.clear()
  }

  public async getSnapshot(): Promise<CloudAccountSnapshot> {
    return this.#authorizedJson<CloudAccountSnapshot>('/v1/account/usage')
  }

  public async getBenefits(): Promise<CloudAccountBenefitsSnapshot> {
    return this.#authorizedJson<CloudAccountBenefitsSnapshot>('/v1/account/benefits')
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
