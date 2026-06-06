import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'

import {
  type AirJellyModelTierId,
  getAirJellyModelLabel,
  isAirJellyModelTierId,
} from '@velaros/core/constants/modelCatalog'
import { logRuntime } from '@velaros/core/logger'
import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'
import { TimerScope } from '@velaros/core/utils/TimerScope'

import { AirJellyGatewaySessionStore, type AirJellySession } from './AirJellyGatewaySessionStore'
import {
  type AirJellyGatewayRuntimeConfig,
  AirJellyGatewaySigner,
  type FetchInit,
  type FetchInput,
} from './AirJellyGatewaySigner'

type FetchBody = NonNullable<FetchInit> extends { body?: infer T } ? T : unknown

export interface AirJellyAgentModelConfig {
  provider: string
  model: string
  contextWindow?: number
  maxOutputTokens?: number
  reasoning?: boolean
  region?: string
}

export interface AirJellyEmbeddingInfo {
  model: string
  dimensions: number
}

export interface AirJellyModelTierOption {
  tier: AirJellyModelTierId
  label: string
  minPlan: string
  available: boolean
}

export interface AirJellyModelTierList {
  tiers: AirJellyModelTierOption[]
  defaultTier: AirJellyModelTierId
  highestAvailableTier: AirJellyModelTierId
}

export interface AirJellyGatewayHostBridge {
  openExternal(url: string): Promise<void> | void
  getUserDataPath(): string
  getAppVersion(): string
}

export interface AirJellyGatewayClientOptions {
  configCacheTtlMs?: number
  now?: () => number
  airJellyAuthStoragePath?: string
  requestTimeoutMs?: number
}

const DefaultGatewayURL = 'https://airjelly-server-production.up.railway.app'
const DefaultSupabaseURL = 'https://cmxoaabrzxxchikydykw.supabase.co'
const DefaultSupabaseAnonKey = 'sb_publishable_i5GnvmS6bGltpHPmShIwbw_4OWoRLPb'
const DefaultLoginPort = 19877
const DefaultGatewayConfigCacheTtlMs = 5 * 60 * 1000
const DefaultGatewayRequestTimeoutMs = 30_000
const DefaultAirJellyUserData = platformCompatibility.getDefaultAppDataPath('AirJelly', {
  homeDir: homedir(),
})

function trimGatewayUrl(value: string): string {
  return value.trim().endsWith('/') ? value.trim().slice(0, -1) : value.trim()
}

function resolveGatewayTier(tier?: LooseOptional<string>): Nullable<AirJellyModelTierId> {
  const normalizedTier = tier?.trim() ?? ''
  return isAirJellyModelTierId(normalizedTier) ? normalizedTier : null
}

export function buildAirJellyAgentModelUrl(
  gatewayUrl: string,
  tier?: LooseOptional<string>
): string {
  const url = new URL(`${trimGatewayUrl(gatewayUrl)}/api/ai/agent-model`)
  const gatewayTier = resolveGatewayTier(tier)
  if (gatewayTier) {
    url.searchParams.set('tier', gatewayTier)
  }
  return url.toString()
}

export function buildAirJellyModelTiersUrl(gatewayUrl: string): string {
  return `${trimGatewayUrl(gatewayUrl)}/api/ai/model-tiers`
}

/**
 * AirJelly Gateway 客户端。
 *
 * 负责 Gateway URL 解析、Supabase OAuth/refresh token 登录、请求签名、
 * agent model/embedding info 缓存，以及通过 Gateway 代理 fetch。
 */
class AirJellyGatewayClient {
  private hostBridge: Partial<AirJellyGatewayHostBridge> = {}
  // 当前进程内的访问令牌缓存，过期或 401 时会尝试 refresh。
  private accessToken = ''
  private refreshToken = ''
  private expiresAt = 0
  // 登录/刷新/配置请求用 Promise 去重，避免并发弹出多个 OAuth 窗口或重复请求。
  private loginPromise: Nullable<Promise<string>> = null
  private refreshPromise: Nullable<Promise<string>> = null
  private agentModelPromise: Nullable<Promise<AirJellyAgentModelConfig>> = null
  private agentModelCacheKey = ''
  private agentModelCacheExpiresAt = 0
  private modelTiersPromise: Nullable<Promise<AirJellyModelTierList>> = null
  private modelTiersGatewayUrl = ''
  private modelTiersCacheExpiresAt = 0
  private embeddingInfoPromise: Nullable<Promise<AirJellyEmbeddingInfo>> = null
  private embeddingInfoGatewayUrl = ''
  private embeddingInfoCacheExpiresAt = 0
  private readonly rejectedSessionFingerprints = new Set<string>()
  private readonly signer = new AirJellyGatewaySigner()
  private readonly sessionStore = new AirJellyGatewaySessionStore()
  private readonly log = logRuntime.tag('AirJellyGatewayClient')
  private readonly configCacheTtlMs: number
  private readonly requestTimeoutMs: number
  private readonly now: () => number
  private readonly airJellyAuthStoragePath: Nullable<string>
  /** headless eval 模式：不写桌面 session cache，且禁止回落到交互式 OAuth。 */
  private persistSession = true
  private interactiveLoginAllowed = true

  constructor(
    hostBridge: Partial<AirJellyGatewayHostBridge> = {},
    options: AirJellyGatewayClientOptions = {}
  ) {
    this.configCacheTtlMs = Math.max(0, options.configCacheTtlMs ?? DefaultGatewayConfigCacheTtlMs)
    this.requestTimeoutMs = Math.max(1, options.requestTimeoutMs ?? DefaultGatewayRequestTimeoutMs)
    this.now = options.now ?? (() => Date.now())
    this.airJellyAuthStoragePath = toNullable(options.airJellyAuthStoragePath)
    this.configureHost(hostBridge)
  }

  public configureHost(hostBridge: Partial<AirJellyGatewayHostBridge>): void {
    this.hostBridge = { ...this.hostBridge, ...hostBridge }
  }

  /**
   * 为无头 eval / CI 注入 refresh token。
   *
   * 仅 eval harness 在独立进程里调用；不会把 token 写入桌面端 session cache，
   * 且 refresh 失败时不会弹出 Google OAuth。
   */
  public configureHeadlessSession(refreshToken: string): void {
    const normalized = refreshToken.trim()
    if (!normalized) {
      throw new Error('AirJelly headless session 的 refresh token 不能为空')
    }

    this.setSessionFields('', normalized, 0)
    this.persistSession = false
    this.interactiveLoginAllowed = false
  }

  /** 解析 Gateway URL，空配置使用默认线上 Gateway。 */
  public resolveGatewayUrl(baseURL?: string): string {
    const configured = baseURL || DefaultGatewayURL
    return trimGatewayUrl(configured)
  }

  /**
   * 发送带 AirJelly 签名的请求。
   *
   * 请求前确保 access token 可用；遇到 401 时尝试刷新 token 并重放一次请求。
   */
  public async fetch(gatewayUrl: string, input: FetchInput, init?: FetchInit): Promise<Response> {
    const config = this.getRuntimeConfig(gatewayUrl)
    const token = await this.ensureAccessToken(config)
    const response = await this.fetchWithTimeout(
      'gateway request',
      input,
      this.signer.buildSignedInit(config, input, init, token)
    )

    if (response.status === 401) {
      const rejectedSession = this.getCurrentSession()
      this.accessToken = ''
      if (this.refreshToken) {
        const refreshedToken = await this.refreshSession(config)
        if (refreshedToken) {
          // 401 重放只有在 body 可以被安全重发时才允许：ReadableStream / Blob /
          // FormData 一旦被首次 fetch 消费，再次发送会拿到空 body 或抛错；string /
          // ArrayBuffer / Uint8Array / URLSearchParams 才是真正“可重放”的纯数据。
          // 不可重放路径需要调用方在 init 上提供 bodyFactory，由我们重新构造 body。
          if (!this.isReplayableInit(init)) {
            // 没办法安全重放，直接返回 401 让上层决定下一步（通常是触发登录）。
            return response
          }
          return this.fetchWithTimeout(
            'gateway replay request',
            input,
            this.signer.buildSignedInit(
              config,
              input,
              this.cloneInitForReplay(init),
              refreshedToken
            )
          )
        }
      }
      this.rejectSession(config, rejectedSession)
    }

    return response
  }

  private async fetchWithTimeout(
    label: string,
    input: FetchInput,
    init: FetchInit
  ): Promise<Response> {
    return this.withRequestTimeout(label, async (signal) => {
      const merged = this.mergeFetchSignals(init, signal)
      try {
        return await globalThis.fetch(input, merged.init)
      } finally {
        merged.cleanup()
      }
    })
  }

  private async withRequestTimeout<T>(
    label: string,
    task: (signal: AbortSignal) => Promise<T>
  ): Promise<T> {
    const timers = new TimerScope({ name: `AirJellyGatewayClient.${label}` })

    try {
      return await timers.withTimeout(this.requestTimeoutMs, task, {
        label,
        timeoutMessage: `AirJelly ${label} 请求超时`,
      })
    } finally {
      timers.dispose()
    }
  }

  private mergeFetchSignals(
    init: FetchInit,
    timeoutSignal: AbortSignal
  ): { init: FetchInit; cleanup: () => void } {
    const existingSignal = init?.signal
    if (!existingSignal) return {
        init: {
          ...init,
          signal: timeoutSignal,
        },
        cleanup: () => undefined,
      }

    const controller = new AbortController()
    const abortFrom = (signal: AbortSignal): void => {
      if (!controller.signal.aborted) {
        controller.abort(signal.reason)
      }
    }
    const abortFromTimeout = (): void => abortFrom(timeoutSignal)
    const abortFromExisting = (): void => abortFrom(existingSignal)

    timeoutSignal.addEventListener('abort', abortFromTimeout, { once: true })
    existingSignal.addEventListener('abort', abortFromExisting, { once: true })
    if (timeoutSignal.aborted) abortFrom(timeoutSignal)
    if (existingSignal.aborted) abortFrom(existingSignal)

    return {
      init: {
        ...init,
        signal: controller.signal,
      },
      cleanup: () => {
        timeoutSignal.removeEventListener('abort', abortFromTimeout)
        existingSignal.removeEventListener('abort', abortFromExisting)
      },
    }
  }

  /**
   * 判断 init.body 是否可以在 401 重放路径中安全重发。
   *
   * 也允许调用方显式提供 init.bodyFactory（() => init body）来覆盖判定，
   * 例如 multipart / stream 等场景由调用方负责重建 body。
   */
  private isReplayableInit(init?: FetchInit): boolean {
    if (!init) return true
    const record = init as FetchInit & { bodyFactory?: () => FetchBody }
    if (record.bodyFactory) return true
    const body = record.body
    if (!isPresent(body)) return true
    if (isString(body)) return true
    if (body instanceof URLSearchParams) return true
    if (body instanceof ArrayBuffer) return true
    if (ArrayBuffer.isView(body)) return true
    // ReadableStream / Blob / FormData：消费一次后无法安全重放
    return false
  }

  /** 重放时优先调用 bodyFactory 重建 body，避免共享同一份已消费实例。 */
  private cloneInitForReplay(init?: FetchInit): FetchInit {
    if (!init) return init
    const factory = (init as FetchInit & { bodyFactory?: () => FetchBody }).bodyFactory
    if (!factory) return init
    return { ...(init as object), body: factory() } as FetchInit
  }

  /** 读取并缓存 Gateway 当前 agent 模型配置。 */
  public async getAgentModelConfig(
    gatewayUrl: string,
    tier?: LooseOptional<string>
  ): Promise<AirJellyAgentModelConfig> {
    const normalizedGatewayUrl = this.resolveGatewayUrl(gatewayUrl)
    const gatewayTier = resolveGatewayTier(tier)
    const cacheKey = `${normalizedGatewayUrl}:${gatewayTier ?? 'auto'}`

    if (
      !this.agentModelPromise ||
      this.agentModelCacheKey !== cacheKey ||
      !this.isRuntimeConfigCacheFresh(this.agentModelCacheExpiresAt)
    ) {
      this.agentModelCacheKey = cacheKey
      this.agentModelCacheExpiresAt = this.nextRuntimeConfigCacheExpiresAt()
      this.agentModelPromise = this.fetchAgentModelConfig(normalizedGatewayUrl, gatewayTier).catch(
        async (error) => {
          this.agentModelPromise = null
          this.agentModelCacheKey = ''
          this.agentModelCacheExpiresAt = 0
          if (!gatewayTier) {
            throw error
          }

          const fallbackTier = await this.resolveFallbackTier(normalizedGatewayUrl, gatewayTier)
          if (fallbackTier) {
            this.log.debug('AirJelly tier 不可用，回退到可用 tier', {
              requestedTier: gatewayTier,
              fallbackTier,
              error: String(error),
            })
            return this.getAgentModelConfig(normalizedGatewayUrl, fallbackTier)
          }

          this.log.debug('AirJelly tier 不可用，回退到 legacy agent-model', {
            requestedTier: gatewayTier,
            error: String(error),
          })
          return this.getAgentModelConfig(normalizedGatewayUrl)
        }
      )
    }

    return this.agentModelPromise
  }

  /** 读取并缓存 Gateway 可用模型 tier。 */
  public async getModelTiers(gatewayUrl: string): Promise<AirJellyModelTierList> {
    const normalizedGatewayUrl = this.resolveGatewayUrl(gatewayUrl)
    if (
      !this.modelTiersPromise ||
      this.modelTiersGatewayUrl !== normalizedGatewayUrl ||
      !this.isRuntimeConfigCacheFresh(this.modelTiersCacheExpiresAt)
    ) {
      this.modelTiersGatewayUrl = normalizedGatewayUrl
      this.modelTiersCacheExpiresAt = this.nextRuntimeConfigCacheExpiresAt()
      this.modelTiersPromise = this.fetchModelTiers(normalizedGatewayUrl).catch((error) => {
        this.modelTiersPromise = null
        this.modelTiersGatewayUrl = ''
        this.modelTiersCacheExpiresAt = 0
        throw error
      })
    }

    return this.modelTiersPromise
  }

  /** 读取并缓存 Gateway embedding 模型信息。 */
  public async getEmbeddingInfo(gatewayUrl: string): Promise<AirJellyEmbeddingInfo> {
    const normalizedGatewayUrl = this.resolveGatewayUrl(gatewayUrl)
    if (
      !this.embeddingInfoPromise ||
      this.embeddingInfoGatewayUrl !== normalizedGatewayUrl ||
      !this.isRuntimeConfigCacheFresh(this.embeddingInfoCacheExpiresAt)
    ) {
      this.embeddingInfoGatewayUrl = normalizedGatewayUrl
      this.embeddingInfoCacheExpiresAt = this.nextRuntimeConfigCacheExpiresAt()
      this.embeddingInfoPromise = this.fetchEmbeddingInfo(normalizedGatewayUrl).catch((error) => {
        this.embeddingInfoPromise = null
        this.embeddingInfoGatewayUrl = ''
        this.embeddingInfoCacheExpiresAt = 0
        throw error
      })
    }

    return this.embeddingInfoPromise
  }

  public clearRuntimeConfigCache(): void {
    this.agentModelPromise = null
    this.agentModelCacheKey = ''
    this.agentModelCacheExpiresAt = 0
    this.modelTiersPromise = null
    this.modelTiersGatewayUrl = ''
    this.modelTiersCacheExpiresAt = 0
    this.embeddingInfoPromise = null
    this.embeddingInfoGatewayUrl = ''
    this.embeddingInfoCacheExpiresAt = 0
  }

  private isRuntimeConfigCacheFresh(expiresAt: number): boolean {
    return expiresAt > this.now()
  }

  private nextRuntimeConfigCacheExpiresAt(): number {
    return this.now() + this.configCacheTtlMs
  }

  /** 请求 Gateway agent-model 接口并校验必需字段。 */
  private async fetchAgentModelConfig(
    gatewayUrl: string,
    tier?: LooseOptional<string>
  ): Promise<AirJellyAgentModelConfig> {
    const normalizedGatewayUrl = this.resolveGatewayUrl(gatewayUrl)
    const response = await this.fetch(
      normalizedGatewayUrl,
      buildAirJellyAgentModelUrl(normalizedGatewayUrl, tier),
      {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      }
    )

    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new Error(`AirJelly agent-model 加载失败 (${response.status}): ${text}`)
    }

    const config = (await response.json()) as Partial<AirJellyAgentModelConfig> & {
      max_output_tokens?: number
    }
    if (!config.provider || !config.model) {
      throw new Error('AirJelly agent-model 响应缺少 provider/model')
    }

    return {
      provider: config.provider,
      model: config.model,
      contextWindow: config.contextWindow,
      maxOutputTokens: config.maxOutputTokens ?? config.max_output_tokens,
      reasoning: config.reasoning,
      region: config.region,
    }
  }

  /** 请求 Gateway model-tiers 接口并校验必需字段。 */
  private async fetchModelTiers(gatewayUrl: string): Promise<AirJellyModelTierList> {
    const normalizedGatewayUrl = this.resolveGatewayUrl(gatewayUrl)
    const response = await this.fetch(
      normalizedGatewayUrl,
      buildAirJellyModelTiersUrl(normalizedGatewayUrl),
      {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      }
    )

    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new Error(`AirJelly model-tiers 加载失败 (${response.status}): ${text}`)
    }

    return this.normalizeModelTiers(await response.json())
  }

  private normalizeModelTiers(raw: unknown): AirJellyModelTierList {
    const payload = isPlainObject(raw) ? raw : {}
    const tiers = (isArray(payload.tiers) ? payload.tiers : [])
      .map((item): Nullable<AirJellyModelTierOption> => {
        if (!isPlainObject(item)) return null

        const tier = String(item.tier ?? '').trim()
        if (!isAirJellyModelTierId(tier)) return null

        const label = String(item.label ?? '').trim()
        const minPlan = String(item.minPlan ?? '').trim()
        return {
          tier,
          label: label || getAirJellyModelLabel(tier),
          minPlan: minPlan || 'free',
          available: Boolean(item.available),
        }
      })
      .filter(isPresent)

    if (tiers.isEmpty) {
      throw new Error('AirJelly model-tiers 响应缺少 tiers')
    }

    const defaultTier = resolveGatewayTier(
      optionalWhen(isString, payload.defaultTier)
    )
    const highestAvailableTier = resolveGatewayTier(
      optionalWhen(isString, payload.highestAvailableTier)
    )
    const firstAvailableTier = tiers.find((tier) => tier.available)?.tier ?? tiers[0].tier

    return {
      tiers,
      defaultTier: defaultTier ?? firstAvailableTier,
      highestAvailableTier: highestAvailableTier ?? firstAvailableTier,
    }
  }

  private async resolveFallbackTier(
    gatewayUrl: string,
    requestedTier: AirJellyModelTierId
  ): Promise<Nullable<AirJellyModelTierId>> {
    try {
      const modelTiers = await this.getModelTiers(gatewayUrl)
      return toNullable(
        modelTiers.tiers.find((tier) => tier.available && tier.tier !== requestedTier)?.tier ??
          (modelTiers.defaultTier !== requestedTier ? modelTiers.defaultTier : null)
      )
    } catch (error) {
      this.log.debug('读取 AirJelly fallback tier 失败', { error: String(error) })
      return null
    }
  }

  /** 请求 Gateway embedding-info 接口并校验必需字段。 */
  private async fetchEmbeddingInfo(gatewayUrl: string): Promise<AirJellyEmbeddingInfo> {
    const normalizedGatewayUrl = this.resolveGatewayUrl(gatewayUrl)
    const response = await this.fetch(
      normalizedGatewayUrl,
      `${normalizedGatewayUrl}/api/ai/embedding-info`,
      {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      }
    )

    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new Error(`AirJelly embedding-info 加载失败 (${response.status}): ${text}`)
    }

    const info = (await response.json()) as Partial<AirJellyEmbeddingInfo>
    if (!info.model || !isNumber(info.dimensions)) {
      throw new Error('AirJelly embedding-info 响应缺少 model/dimensions')
    }

    return {
      model: info.model,
      dimensions: info.dimensions,
    }
  }

  /** 构造 Gateway 运行时配置和本地 session cache 路径。 */
  private getRuntimeConfig(gatewayUrl: string): AirJellyGatewayRuntimeConfig {
    const userDataPath = this.getUserDataPath()

    return {
      gatewayUrl: this.resolveGatewayUrl(gatewayUrl),
      supabaseUrl: this.trimTrailingSlash(DefaultSupabaseURL),
      supabaseAnonKey: DefaultSupabaseAnonKey,
      loginPort: DefaultLoginPort,
      sessionCachePath: join(userDataPath, 'airjelly-session.json'),
      airJellyAuthStoragePath:
        this.airJellyAuthStoragePath ?? join(DefaultAirJellyUserData, 'supabase-auth.json'),
      clientVersion: this.getAppVersion(),
    }
  }

  /**
   * 确保有可用 access token。
   *
   * 优先读取本地 session，其次 refresh token，最后启动 Google OAuth 登录。
   */
  private async ensureAccessToken(config: AirJellyGatewayRuntimeConfig): Promise<string> {
    this.hydrateSession(config)

    if (this.isAccessTokenFresh()) return this.accessToken

    if (this.refreshToken) {
      const refreshed = await this.refreshSession(config)
      if (refreshed) return refreshed
    }

    if (!this.interactiveLoginAllowed) {
      throw new Error(
        'AirJelly 无头 session 不可用：refresh token 无效或已过期，且 eval 模式禁止交互式 OAuth。请检查 VELAROS_EVAL_AIRJELLY_REFRESH_TOKEN。'
      )
    }

    return this.loginWithGoogle(config)
  }

  /** 从 session store 恢复进程内 token。 */
  private hydrateSession(config: AirJellyGatewayRuntimeConfig): void {
    if (this.accessToken || this.refreshToken) return

    const session = this.sessionStore
      .getSessionCandidates(config)
      .find((candidate) => !this.isRejectedSession(candidate))
    if (!session) return

    this.applySession(session)
  }

  /** access token 至少还剩 120 秒才认为新鲜。 */
  private isAccessTokenFresh(): boolean {
    if (!this.accessToken) return false

    if (!this.expiresAt) return true

    return this.expiresAt > Math.floor(Date.now() / 1000) + 120
  }

  /** 刷新 session，使用 Promise 去重。 */
  private async refreshSession(config: AirJellyGatewayRuntimeConfig): Promise<string> {
    if (this.refreshPromise) return this.refreshPromise

    this.refreshPromise = this.doRefreshSession(config).finally(() => {
      this.refreshPromise = null
    })
    return this.refreshPromise
  }

  /** 调用 Supabase refresh_token 换取新 session。 */
  private async doRefreshSession(config: AirJellyGatewayRuntimeConfig): Promise<string> {
    const response = await this.withRequestTimeout('session refresh', (signal) =>
      fetch(`${config.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
        method: 'POST',
        headers: {
          apikey: config.supabaseAnonKey,
          Authorization: `Bearer ${config.supabaseAnonKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ refresh_token: this.refreshToken }),
        signal,
      })
    )

    if (!response.ok) {
      // refresh 失败说明缓存不可用，清空后进入完整登录流程。
      this.setSessionFields('', '', 0)
      return ''
    }

    const session = await response.json()
    if (!isPlainObject(session)) return ''
    this.applySession(
      this.persistSession
        ? this.sessionStore.rememberSession(config, session, this.refreshToken)
        : this.sessionStore.normalizeAuthResponse(session, this.refreshToken)
    )
    return this.accessToken
  }

  /** 启动 Google OAuth 登录，使用 Promise 去重。 */
  private async loginWithGoogle(config: AirJellyGatewayRuntimeConfig): Promise<string> {
    if (this.loginPromise) return this.loginPromise

    this.loginPromise = this.doLoginWithGoogle(config).finally(() => {
      this.loginPromise = null
    })
    return this.loginPromise
  }

  /** 执行 PKCE Google OAuth 登录流程。 */
  private async doLoginWithGoogle(config: AirJellyGatewayRuntimeConfig): Promise<string> {
    const codeVerifier = this.randomBase64Url(64)
    const codeChallenge = this.sha256Base64Url(codeVerifier)
    const redirectTo = `http://localhost:${config.loginPort}/callback`
    const authUrl = new URL(`${config.supabaseUrl}/auth/v1/authorize`)
    authUrl.searchParams.set('provider', 'google')
    authUrl.searchParams.set('redirect_to', redirectTo)
    authUrl.searchParams.set('code_challenge', codeChallenge)
    authUrl.searchParams.set('code_challenge_method', 's256')

    const code = await this.waitForOAuthCode(config.loginPort, String(authUrl))
    const response = await this.withRequestTimeout('pkce token exchange', (signal) =>
      fetch(`${config.supabaseUrl}/auth/v1/token?grant_type=pkce`, {
        method: 'POST',
        headers: {
          apikey: config.supabaseAnonKey,
          Authorization: `Bearer ${config.supabaseAnonKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ auth_code: code, code_verifier: codeVerifier }),
        signal,
      })
    )

    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new Error(`AirJelly Google 登录换取 token 失败 (${response.status}): ${text}`)
    }

    const session = await response.json()
    if (!isPlainObject(session)) {
      throw new Error('AirJelly Google 登录返回的 session 格式无效')
    }
    this.applySession(this.sessionStore.rememberSession(config, session, this.refreshToken))
    return this.accessToken
  }

  /** 把 session 写入进程内 token 字段。 */
  private applySession(session: AirJellySession): void {
    this.setSessionFields(session.access_token, session.refresh_token, session.expires_at)
  }

  private setSessionFields(
    accessToken: string,
    refreshToken: string,
    expiresAt: number,
    options: { forceRuntimeConfigCacheClear?: boolean } = {}
  ): void {
    const sessionChanged =
      this.accessToken !== accessToken ||
      this.refreshToken !== refreshToken ||
      this.expiresAt !== expiresAt

    this.accessToken = accessToken
    this.refreshToken = refreshToken
    this.expiresAt = expiresAt

    if (sessionChanged || options.forceRuntimeConfigCacheClear) {
      this.clearRuntimeConfigCache()
    }
  }

  private getCurrentSession(): Nullable<AirJellySession> {
    if (!this.accessToken && !this.refreshToken) return null

    return {
      access_token: this.accessToken,
      refresh_token: this.refreshToken,
      expires_at: this.expiresAt,
    }
  }

  private rejectSession(
    config: AirJellyGatewayRuntimeConfig,
    session: Nullable<AirJellySession>
  ): void {
    if (!session) return

    this.rejectedSessionFingerprints.add(this.getSessionFingerprint(session))
    this.sessionStore.forgetSession(config, session)
    this.setSessionFields('', '', 0, { forceRuntimeConfigCacheClear: true })
  }

  private isRejectedSession(session: AirJellySession): boolean {
    return this.rejectedSessionFingerprints.has(this.getSessionFingerprint(session))
  }

  private getSessionFingerprint(session: AirJellySession): string {
    return createHash('sha256')
      .update(`${session.access_token}\n${session.refresh_token}`)
      .digest('hex')
  }

  /**
   * 启动本地回调服务器等待 OAuth code。
   *
   * 服务器只接受 /callback，成功/失败都会清理 server 和 timeout。
   */
  private waitForOAuthCode(port: number, authUrl: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        const url = new URL(req.url || '/', `http://127.0.0.1:${port}`)
        if (url.pathname !== '/callback') {
          res.writeHead(404).end('Not Found')
          return
        }

        const error = url.searchParams.get('error_description') || url.searchParams.get('error')
        if (error) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(`<h1>AirJelly login failed</h1><p>${this.escapeHtml(error)}</p>`)
          cleanup()
          reject(new Error(error))
          return
        }

        const code = url.searchParams.get('code')
        if (!code) {
          res.writeHead(400).end('Missing code')
          cleanup()
          reject(new Error('AirJelly OAuth callback did not include code'))
          return
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end('<h1>AirJelly login complete</h1><p>You can close this window.</p>')
        cleanup()
        resolve(code)
      })

      const timers = new TimerScope({ name: 'AirJellyGatewayClient.login' })
      const timeout = timers.after(5 * 60 * 1000, () => {
        cleanup()
        reject(new Error('等待 AirJelly Google 登录超时'))
      })

      const cleanup = (): void => {
        timeout.cancel()
        timers.dispose()
        server.close()
      }

      // 必须 cleanup 后再 reject：否则 server 持续 listen 端口，timeout 也不会
      // 被取消，下次走登录流程时会因为端口占用直接失败。
      server.once('error', (err) => {
        cleanup()
        reject(err)
      })
      server.listen(port, 'localhost', () => {
        void this.openExternal(authUrl)
      })
    })
  }

  /** 打开系统浏览器；宿主未注入或失败时使用平台 fallback 命令。 */
  private async openExternal(url: string): Promise<void> {
    try {
      if (this.hostBridge.openExternal) {
        await this.hostBridge.openExternal(url)
        return
      }
    } catch (error) {
      this.log.debug('主机打开外部链接失败，使用平台兜底', { url, error })
      // Fall back to a platform command below.
    }

    const fallback = platformCompatibility.getOpenExternalFallbackSpec(url, process.env)
    spawn(fallback.file, fallback.args, { detached: true, stdio: 'ignore' }).unref()
  }

  /** 获取宿主 userData，非宿主环境回退默认应用数据路径。 */
  private getUserDataPath(): string {
    try {
      const userDataPath = this.hostBridge.getUserDataPath?.()
      if (userDataPath) return userDataPath
    } catch (error) {
      this.log.debug('主机用户数据路径不可用，使用默认路径', { error })
      // Fall back to the package default below.
    }

    return platformCompatibility.getDefaultAppDataPath('VelarOS-Desktop', {
      homeDir: homedir(),
    })
  }

  /** 获取宿主应用版本，测试/非宿主环境下使用默认版本。 */
  private getAppVersion(): string {
    try {
      return this.hostBridge.getAppVersion?.() || '0.1.0'
    } catch (error) {
      this.log.debug('主机应用版本不可用，使用默认版本', { error })
      return '0.1.0'
    }
  }

  /** 生成 PKCE code_verifier。 */
  private randomBase64Url(bytes: number): string {
    return randomBytes(bytes).toString('base64url')
  }

  /** 生成 PKCE code_challenge。 */
  private sha256Base64Url(value: string): string {
    return createHash('sha256').update(value).digest('base64url')
  }

  /** 去掉 URL 尾部斜杠。 */
  private trimTrailingSlash(value: string): string {
    return value.endsWith('/') ? value.slice(0, -1) : value
  }

  /** OAuth 错误页面输出前做 HTML 转义。 */
  private escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (char) => {
      switch (char) {
        case '&':
          return '&amp;'
        case '<':
          return '&lt;'
        case '>':
          return '&gt;'
        case '"':
          return '&quot;'
        default:
          return '&#39;'
      }
    })
  }
}

export { AirJellyGatewayClient }
export const airJellyGatewayClient = new AirJellyGatewayClient()
