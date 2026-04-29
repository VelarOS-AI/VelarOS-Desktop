import { spawn } from 'child_process'
import { createHash, createHmac, randomBytes, randomUUID } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { createServer } from 'http'
import { homedir, platform } from 'os'
import { dirname, join } from 'path'
import electron from 'electron'

type FetchInput = Parameters<typeof fetch>[0]
type FetchInit = Parameters<typeof fetch>[1]

interface AirJellySession {
  access_token: string
  refresh_token: string
  expires_at: number
}

export interface AirJellyAgentModelConfig {
  provider: string
  model: string
  contextWindow?: number
  maxTokens?: number
  reasoning?: boolean
  region?: string
}

export interface AirJellyEmbeddingInfo {
  model: string
  dimensions: number
}

interface AirJellyGatewayRuntimeConfig {
  gatewayUrl: string
  supabaseUrl: string
  supabaseAnonKey: string
  loginPort: number
  sessionCachePath: string
  airJellyAuthStoragePath: string
  clientVersion: string
}

const DefaultGatewayURL = 'https://airjelly-server-production.up.railway.app'
const DefaultSupabaseURL = 'https://cmxoaabrzxxchikydykw.supabase.co'
const DefaultSupabaseAnonKey = 'sb_publishable_i5GnvmS6bGltpHPmShIwbw_4OWoRLPb'
const DefaultLoginPort = 19877
const DefaultAirJellyUserData = join(homedir(), 'Library/Application Support/AirJelly')
const LegacyVelarSessionCache = join(
  homedir(),
  'Library/Application Support/VelarOS-Desktop/airjelly-dev-session.json'
)
const { app, shell } = electron

const EmbeddedGatewaySigningParts = {
  partA: 'AibHvxIkZd9nk862Kf4IeQ==',
  maskA: '8f+i4z7pYwndR8RL8DCWDw==',
  partB: 'T1ckQcccxJ9hx4r5Q4tIOw==',
  maskB: 'ToNZbMr5SwilRx+PK0MSIQ==',
}

class AirJellyGatewayClient {
  private accessToken = ''
  private refreshToken = ''
  private expiresAt = 0
  private loginPromise: Promise<string> | null = null
  private refreshPromise: Promise<string> | null = null
  private agentModelPromise: Promise<AirJellyAgentModelConfig> | null = null
  private agentModelGatewayUrl = ''
  private embeddingInfoPromise: Promise<AirJellyEmbeddingInfo> | null = null
  private embeddingInfoGatewayUrl = ''
  private secret: Buffer | null = null

  resolveGatewayUrl(baseURL?: string): string {
    const configured =
      baseURL || process.env.AIRJELLY_GATEWAY_URL || process.env.AI_GATEWAY_URL || DefaultGatewayURL
    const normalized = this.trimTrailingSlash(configured.trim())

    if (normalized === 'http://127.0.0.1:39391/v1' || normalized === 'http://localhost:39391/v1') {
      return DefaultGatewayURL
    }

    return normalized
      .replace(/\/proxy\/[^/]+(?:\/v1beta|\/v1)?$/i, '')
      .replace(/\/bridge\/[^/]+(?:\/v1)?$/i, '')
      .replace(/\/api\/ai$/i, '')
      .replace(/\/v1$/i, '')
  }

  async fetch(gatewayUrl: string, input: FetchInput, init?: FetchInit): Promise<Response> {
    const config = this.getRuntimeConfig(gatewayUrl)
    const token = await this.ensureAccessToken(config)
    const response = await globalThis.fetch(input, this.buildSignedInit(config, input, init, token))

    if (response.status === 401 && this.refreshToken) {
      this.accessToken = ''
      const refreshedToken = await this.refreshSession(config)
      if (refreshedToken) {
        return globalThis.fetch(input, this.buildSignedInit(config, input, init, refreshedToken))
      }
    }

    return response
  }

  async getAgentModelConfig(gatewayUrl: string): Promise<AirJellyAgentModelConfig> {
    const normalizedGatewayUrl = this.resolveGatewayUrl(gatewayUrl)
    if (!this.agentModelPromise || this.agentModelGatewayUrl !== normalizedGatewayUrl) {
      this.agentModelGatewayUrl = normalizedGatewayUrl
      this.agentModelPromise = this.fetchAgentModelConfig(normalizedGatewayUrl).catch((error) => {
        this.agentModelPromise = null
        this.agentModelGatewayUrl = ''
        throw error
      })
    }

    return this.agentModelPromise
  }

  async getEmbeddingInfo(gatewayUrl: string): Promise<AirJellyEmbeddingInfo> {
    const normalizedGatewayUrl = this.resolveGatewayUrl(gatewayUrl)
    if (!this.embeddingInfoPromise || this.embeddingInfoGatewayUrl !== normalizedGatewayUrl) {
      this.embeddingInfoGatewayUrl = normalizedGatewayUrl
      this.embeddingInfoPromise = this.fetchEmbeddingInfo(normalizedGatewayUrl).catch((error) => {
        this.embeddingInfoPromise = null
        this.embeddingInfoGatewayUrl = ''
        throw error
      })
    }

    return this.embeddingInfoPromise
  }

  private async fetchAgentModelConfig(gatewayUrl: string): Promise<AirJellyAgentModelConfig> {
    const normalizedGatewayUrl = this.resolveGatewayUrl(gatewayUrl)
    const response = await this.fetch(
      normalizedGatewayUrl,
      `${normalizedGatewayUrl}/api/ai/agent-model`,
      {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      }
    )

    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new Error(`AirJelly agent-model 加载失败 (${response.status}): ${text}`)
    }

    const config = (await response.json()) as Partial<AirJellyAgentModelConfig>
    if (!config.provider || !config.model) {
      throw new Error('AirJelly agent-model 响应缺少 provider/model')
    }

    return {
      provider: config.provider,
      model: config.model,
      contextWindow: config.contextWindow,
      maxTokens: config.maxTokens,
      reasoning: config.reasoning,
      region: config.region,
    }
  }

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
    if (!info.model || typeof info.dimensions !== 'number') {
      throw new Error('AirJelly embedding-info 响应缺少 model/dimensions')
    }

    return {
      model: info.model,
      dimensions: info.dimensions,
    }
  }

  private getRuntimeConfig(gatewayUrl: string): AirJellyGatewayRuntimeConfig {
    const userDataPath = this.getUserDataPath()

    return {
      gatewayUrl: this.resolveGatewayUrl(gatewayUrl),
      supabaseUrl: this.trimTrailingSlash(
        process.env.AIRJELLY_SUPABASE_URL || process.env.SUPABASE_URL || DefaultSupabaseURL
      ),
      supabaseAnonKey:
        process.env.AIRJELLY_SUPABASE_ANON_KEY ||
        process.env.SUPABASE_ANON_KEY ||
        DefaultSupabaseAnonKey,
      loginPort: this.readPositiveInt(process.env.AIRJELLY_LOGIN_PORT, DefaultLoginPort),
      sessionCachePath:
        process.env.AIRJELLY_DEV_SESSION_CACHE || join(userDataPath, 'airjelly-session.json'),
      airJellyAuthStoragePath:
        process.env.AIRJELLY_AUTH_STORAGE_PATH ||
        join(DefaultAirJellyUserData, 'supabase-auth.json'),
      clientVersion: process.env.AIRJELLY_CLIENT_VERSION || this.getAppVersion(),
    }
  }

  private buildSignedInit(
    config: AirJellyGatewayRuntimeConfig,
    input: FetchInput,
    init: FetchInit | undefined,
    token: string
  ): FetchInit {
    const url = this.getRequestUrl(input)
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined)
    )

    Array.from(headers.keys()).forEach((key) => {
      const lower = key.toLowerCase()
      if (lower === 'authorization' || lower === 'user-agent' || lower.startsWith('x-airjelly-')) {
        headers.delete(key)
      }
    })

    headers.set('Authorization', `Bearer ${token}`)
    headers.set('User-Agent', `AirJelly/${config.clientVersion} (${process.platform})`)

    Object.entries(this.buildSignatureHeaders(method, url)).forEach(([key, value]) => {
      headers.set(key, value)
    })

    return { ...init, headers }
  }

  private buildSignatureHeaders(method: string, url: string): Record<string, string> {
    const timestamp = Math.floor(Date.now() / 1000).toString()
    const nonce = randomUUID()
    const pathname = new URL(url).pathname
    const payload = `${timestamp}${nonce}${method.toUpperCase()}${pathname}`
    const signature = createHmac('sha256', this.getSecret()).update(payload).digest('hex')

    return {
      'X-AirJelly-Timestamp': timestamp,
      'X-AirJelly-Nonce': nonce,
      'X-AirJelly-Signature': signature,
    }
  }

  private getSecret(): Buffer {
    if (this.secret) {
      return this.secret
    }

    const partA = this.xorBuffers(
      Buffer.from(EmbeddedGatewaySigningParts.partA, 'base64'),
      Buffer.from(EmbeddedGatewaySigningParts.maskA, 'base64')
    )
    const partB = this.xorBuffers(
      Buffer.from(EmbeddedGatewaySigningParts.partB, 'base64'),
      Buffer.from(EmbeddedGatewaySigningParts.maskB, 'base64')
    )
    this.secret = Buffer.concat([partA, partB])
    return this.secret
  }

  private xorBuffers(a: Buffer, b: Buffer): Buffer {
    const result = Buffer.alloc(a.length)
    for (let index = 0; index < a.length; index += 1) {
      result[index] = a[index] ^ b[index]
    }
    return result
  }

  private async ensureAccessToken(config: AirJellyGatewayRuntimeConfig): Promise<string> {
    this.hydrateSession(config)

    if (this.isAccessTokenFresh()) {
      return this.accessToken
    }

    if (this.refreshToken) {
      const refreshed = await this.refreshSession(config)
      if (refreshed) {
        return refreshed
      }
    }

    return this.loginWithGoogle(config)
  }

  private hydrateSession(config: AirJellyGatewayRuntimeConfig): void {
    if (this.accessToken || this.refreshToken) {
      return
    }

    const session = this.getSessionCandidates(config)[0]
    if (!session) {
      return
    }

    this.accessToken = session.access_token
    this.refreshToken = session.refresh_token
    this.expiresAt = session.expires_at
  }

  private getSessionCandidates(config: AirJellyGatewayRuntimeConfig): AirJellySession[] {
    return [
      this.readSessionFile(config.sessionCachePath),
      this.readSessionFile(LegacyVelarSessionCache),
      this.readSessionFile(config.airJellyAuthStoragePath),
    ].filter((session): session is AirJellySession => !!session)
  }

  private readSessionFile(path: string): AirJellySession | null {
    if (!path || !existsSync(path)) {
      return null
    }

    try {
      const raw = JSON.parse(readFileSync(path, 'utf8')) as unknown
      const direct = this.normalizeSession(raw)
      if (direct) {
        return direct
      }

      if (raw && typeof raw === 'object') {
        for (const value of Object.values(raw)) {
          const nested = this.normalizeSession(value)
          if (nested) {
            return nested
          }
        }
      }
    } catch {
      return null
    }

    return null
  }

  private normalizeSession(value: unknown): AirJellySession | null {
    if (!value) {
      return null
    }

    if (typeof value === 'string') {
      try {
        return this.normalizeSession(JSON.parse(value) as unknown)
      } catch {
        return null
      }
    }

    if (typeof value !== 'object') {
      return null
    }

    const record = value as Record<string, unknown>
    const candidate = (record.currentSession || record.session || record) as Record<string, unknown>
    const accessToken = this.unwrapBearer(candidate.access_token)
    const refreshToken = String(candidate.refresh_token || '').trim()

    if (!accessToken && !refreshToken) {
      return null
    }

    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_at: Number(candidate.expires_at || 0),
    }
  }

  private isAccessTokenFresh(): boolean {
    if (!this.accessToken) {
      return false
    }

    if (!this.expiresAt) {
      return true
    }

    return this.expiresAt > Math.floor(Date.now() / 1000) + 120
  }

  private async refreshSession(config: AirJellyGatewayRuntimeConfig): Promise<string> {
    if (this.refreshPromise) {
      return this.refreshPromise
    }

    this.refreshPromise = this.doRefreshSession(config).finally(() => {
      this.refreshPromise = null
    })
    return this.refreshPromise
  }

  private async doRefreshSession(config: AirJellyGatewayRuntimeConfig): Promise<string> {
    const response = await fetch(`${config.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: {
        apikey: config.supabaseAnonKey,
        Authorization: `Bearer ${config.supabaseAnonKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ refresh_token: this.refreshToken }),
    })

    if (!response.ok) {
      this.accessToken = ''
      this.refreshToken = ''
      this.expiresAt = 0
      return ''
    }

    const session = (await response.json()) as Record<string, unknown>
    this.rememberSession(config, session)
    return this.accessToken
  }

  private async loginWithGoogle(config: AirJellyGatewayRuntimeConfig): Promise<string> {
    if (this.loginPromise) {
      return this.loginPromise
    }

    this.loginPromise = this.doLoginWithGoogle(config).finally(() => {
      this.loginPromise = null
    })
    return this.loginPromise
  }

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
    const response = await fetch(`${config.supabaseUrl}/auth/v1/token?grant_type=pkce`, {
      method: 'POST',
      headers: {
        apikey: config.supabaseAnonKey,
        Authorization: `Bearer ${config.supabaseAnonKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ auth_code: code, code_verifier: codeVerifier }),
    })

    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new Error(`AirJelly Google 登录换取 token 失败 (${response.status}): ${text}`)
    }

    const session = (await response.json()) as Record<string, unknown>
    this.rememberSession(config, session)
    return this.accessToken
  }

  private rememberSession(
    config: AirJellyGatewayRuntimeConfig,
    session: Record<string, unknown>
  ): void {
    const accessToken = this.unwrapBearer(session.access_token)
    const refreshToken = String(session.refresh_token || '').trim()

    if (!accessToken) {
      throw new Error('AirJelly 登录没有返回 access token')
    }

    this.accessToken = accessToken
    this.refreshToken = refreshToken || this.refreshToken
    this.expiresAt =
      Number(session.expires_at || 0) ||
      Math.floor(Date.now() / 1000) + Number(session.expires_in || 3600)

    mkdirSync(dirname(config.sessionCachePath), { recursive: true })
    writeFileSync(
      config.sessionCachePath,
      JSON.stringify(
        {
          access_token: this.accessToken,
          refresh_token: this.refreshToken,
          expires_at: this.expiresAt,
          saved_at: Math.floor(Date.now() / 1000),
        },
        null,
        2
      ),
      { mode: 0o600 }
    )
  }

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

      const timeout = setTimeout(
        () => {
          cleanup()
          reject(new Error('等待 AirJelly Google 登录超时'))
        },
        5 * 60 * 1000
      )

      const cleanup = (): void => {
        clearTimeout(timeout)
        server.close()
      }

      server.once('error', reject)
      server.listen(port, 'localhost', () => {
        void this.openExternal(authUrl)
      })
    })
  }

  private async openExternal(url: string): Promise<void> {
    try {
      await shell.openExternal(url)
      return
    } catch {
      const currentPlatform = platform()
      if (currentPlatform === 'darwin') {
        spawn('open', [url], { detached: true, stdio: 'ignore' }).unref()
        return
      }

      if (currentPlatform === 'win32') {
        spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref()
        return
      }

      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
    }
  }

  private getUserDataPath(): string {
    try {
      return app.getPath('userData')
    } catch {
      return join(homedir(), 'Library/Application Support/VelarOS-Desktop')
    }
  }

  private getAppVersion(): string {
    try {
      return app.getVersion()
    } catch {
      return '0.1.0'
    }
  }

  private getRequestUrl(input: FetchInput): string {
    if (typeof input === 'string') {
      return input
    }

    if (input instanceof URL) {
      return input.href
    }

    return input.url
  }

  private randomBase64Url(bytes: number): string {
    return randomBytes(bytes).toString('base64url')
  }

  private sha256Base64Url(value: string): string {
    return createHash('sha256').update(value).digest('base64url')
  }

  private unwrapBearer(value: unknown): string {
    return String(value || '')
      .trim()
      .replace(/^Bearer\s+/i, '')
      .trim()
  }

  private readPositiveInt(value: unknown, fallback: number): number {
    const parsed = Number.parseInt(String(value || ''), 10)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
  }

  private trimTrailingSlash(value: string): string {
    return value.endsWith('/') ? value.slice(0, -1) : value
  }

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

export const airJellyGatewayClient = new AirJellyGatewayClient()
