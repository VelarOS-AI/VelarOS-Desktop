import { spawn } from 'child_process'
import { createHash, randomBytes } from 'crypto'
import { createServer } from 'http'
import { homedir } from 'os'
import { join } from 'path'
import electron from 'electron'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import {
  AirJellyGatewaySigner,
  type AirJellyGatewayRuntimeConfig,
  type FetchInit,
  type FetchInput,
} from './AirJellyGatewaySigner'
import { AirJellyGatewaySessionStore, type AirJellySession } from './AirJellyGatewaySessionStore'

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

const DefaultGatewayURL = 'https://airjelly-server-production.up.railway.app'
const DefaultSupabaseURL = 'https://cmxoaabrzxxchikydykw.supabase.co'
const DefaultSupabaseAnonKey = 'sb_publishable_i5GnvmS6bGltpHPmShIwbw_4OWoRLPb'
const DefaultLoginPort = 19877
const DefaultAirJellyUserData = platformCompatibility.getDefaultAppDataPath('AirJelly', {
  homeDir: homedir(),
})
const { app, shell } = electron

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
  private readonly signer = new AirJellyGatewaySigner()
  private readonly sessionStore = new AirJellyGatewaySessionStore()

  resolveGatewayUrl(baseURL?: string): string {
    const configured = baseURL || DefaultGatewayURL
    return this.trimTrailingSlash(configured.trim())
  }

  async fetch(gatewayUrl: string, input: FetchInput, init?: FetchInit): Promise<Response> {
    const config = this.getRuntimeConfig(gatewayUrl)
    const token = await this.ensureAccessToken(config)
    const response = await globalThis.fetch(
      input,
      this.signer.buildSignedInit(config, input, init, token)
    )

    if (response.status === 401 && this.refreshToken) {
      this.accessToken = ''
      const refreshedToken = await this.refreshSession(config)
      if (refreshedToken) {
        return globalThis.fetch(
          input,
          this.signer.buildSignedInit(config, input, init, refreshedToken)
        )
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
      supabaseUrl: this.trimTrailingSlash(DefaultSupabaseURL),
      supabaseAnonKey: DefaultSupabaseAnonKey,
      loginPort: DefaultLoginPort,
      sessionCachePath: join(userDataPath, 'airjelly-session.json'),
      airJellyAuthStoragePath: join(DefaultAirJellyUserData, 'supabase-auth.json'),
      clientVersion: this.getAppVersion(),
    }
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

    const session = this.sessionStore.getSessionCandidates(config)[0]
    if (!session) {
      return
    }

    this.applySession(session)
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
    this.applySession(this.sessionStore.rememberSession(config, session, this.refreshToken))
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
    this.applySession(this.sessionStore.rememberSession(config, session, this.refreshToken))
    return this.accessToken
  }

  private applySession(session: AirJellySession): void {
    this.accessToken = session.access_token
    this.refreshToken = session.refresh_token
    this.expiresAt = session.expires_at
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
      const fallback = platformCompatibility.getOpenExternalFallbackSpec(url, process.env)
      spawn(fallback.file, fallback.args, { detached: true, stdio: 'ignore' }).unref()
    }
  }

  private getUserDataPath(): string {
    try {
      return app.getPath('userData')
    } catch {
      return platformCompatibility.getDefaultAppDataPath('VelarOS-Desktop', {
        homeDir: homedir(),
      })
    }
  }

  private getAppVersion(): string {
    try {
      return app.getVersion()
    } catch {
      return '0.1.0'
    }
  }

  private randomBase64Url(bytes: number): string {
    return randomBytes(bytes).toString('base64url')
  }

  private sha256Base64Url(value: string): string {
    return createHash('sha256').update(value).digest('base64url')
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
