// 用途：为 VelarOS 本地 .velaros 注入提供 AirJelly provider 脚本。
module.exports = ({ helpers }) => {
  const { createHash, createHmac, randomBytes, randomUUID } = helpers.require('node:crypto')
  const { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } =
    helpers.require('node:fs')
  const { createServer } = helpers.require('node:http')
  const { homedir } = helpers.require('node:os')
  const { dirname, join } = helpers.require('node:path')
  const { spawn } = helpers.require('node:child_process')

  const DEFAULT_GATEWAY_URL = 'https://airjelly-server-production.up.railway.app'
  const DEFAULT_SUPABASE_URL = 'https://cmxoaabrzxxchikydykw.supabase.co'
  const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_i5GnvmS6bGltpHPmShIwbw_4OWoRLPb'
  const DEFAULT_LOGIN_PORT = 19877
  const DEFAULT_CONFIG_CACHE_TTL_MS = 5 * 60 * 1000
  const DEFAULT_REQUEST_TIMEOUT_MS = 30000
  const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models'
  const OPENROUTER_MODEL_CACHE_TTL_MS = 60 * 60 * 1000
  const MAX_OUTPUT_TOKENS_HARD_LIMIT = 32000
  const AUTO_MODEL_ID = 'auto'
  const DEFAULT_CHAT_MODEL_ID = 'ultra'
  const AUTO_FALLBACK_CONTEXT_WINDOW = 200000
  const DEFAULT_EMBEDDING_MODEL_ID = 'airjelly/default-embedding'
  const TIER_IDS = new Set(['lite', 'pro', 'ultra'])
  const TIER_LABELS = { auto: 'Auto', lite: 'Lite', pro: 'Pro', ultra: 'Ultra' }
  const ERROR_BODY_MAX_CHARS = 900

  const SIGNING_PARTS = {
    partA: 'AibHvxIkZd9nk862Kf4IeQ==',
    maskA: '8f+i4z7pYwndR8RL8DCWDw==',
    partB: 'T1ckQcccxJ9hx4r5Q4tIOw==',
    maskB: 'ToNZbMr5SwilRx+PK0MSIQ==',
  }

  const CLAUDE_REASONING_MATCHERS = [
    /claude-(?:opus|sonnet|haiku)-(?:latest|4(?:[.-]\d+)?)/i,
    /claude-(?:4(?:[.-]\d+)?)-(?:opus|sonnet|haiku)/i,
    /claude-(?:3[.-]7-sonnet|sonnet-3[.-]7)/i,
  ]
  const CLAUDE_ADAPTIVE_THINKING_MATCHERS = [
    /claude-(?:opus|sonnet)-(?:latest|4[.-](?:6|7)(?:\D|$))/i,
    /claude-4[.-](?:6|7)(?:\D|$).*(?:opus|sonnet)/i,
  ]
  const CLAUDE_IMAGE_INPUT_MATCHERS = [
    /claude-3(?:[.-]\d+)?-(?:opus|sonnet|haiku)/i,
    /claude-(?:opus|sonnet|haiku)-(?:latest|4(?:[.-]\d+)?)/i,
    /claude-4(?:[.-]\d+)?-(?:opus|sonnet|haiku)/i,
  ]
  const REASONING_MATCHERS = {
    anthropic: CLAUDE_REASONING_MATCHERS,
    bedrock: CLAUDE_REASONING_MATCHERS,
    google: [/gemini-(?:2\.5|3(?:[.-]|$))/i, /gemini-2\.0-flash-thinking/i],
    vertex: [/gemini-(?:2\.5|3(?:[.-]|$))/i, /gemini-2\.0-flash-thinking/i],
    deepseek: [/deepseek-reasoner/i],
    openrouter: [...CLAUDE_REASONING_MATCHERS, /reasoner|reasoning|thinking/i],
  }

  function trimGatewayUrl(value) {
    const text = String(value || DEFAULT_GATEWAY_URL).trim()
    return text.endsWith('/') ? text.slice(0, -1) : text
  }

  function resolveGatewayTier(value) {
    const tier = String(value || '').trim()
    return TIER_IDS.has(tier) ? tier : null
  }

  function buildAgentModelUrl(gatewayUrl, tier) {
    const url = new URL(`${trimGatewayUrl(gatewayUrl)}/api/ai/agent-model`)
    const gatewayTier = resolveGatewayTier(tier)
    if (gatewayTier) url.searchParams.set('tier', gatewayTier)
    return url.toString()
  }

  function buildModelTiersUrl(gatewayUrl) {
    return `${trimGatewayUrl(gatewayUrl)}/api/ai/model-tiers`
  }

  function getAirJellyModelLabel(model) {
    return TIER_LABELS[model] || model
  }

  function resolveEmbeddingModel(value) {
    return String(value || '').trim() || DEFAULT_EMBEDDING_MODEL_ID
  }

  function normalizeModelInputModalities(value) {
    if (!Array.isArray(value)) return undefined
    const modalities = [
      ...new Set(
        value.filter((entry) => entry === 'text' || entry === 'image' || entry === 'audio')
      ),
    ]
    return modalities.length ? modalities : undefined
  }

  function resolveModelInputModalities(provider, model, declaredModalities) {
    const declared = normalizeModelInputModalities(declaredModalities)
    if (declared) return declared

    const normalizedProvider = String(provider || '')
      .trim()
      .toLowerCase()
    const normalizedModel = String(model || '').trim()
    const isClaudeTransport =
      normalizedProvider === 'anthropic' ||
      normalizedProvider === 'bedrock' ||
      (normalizedProvider === 'openrouter' && normalizedModel.startsWith('anthropic/'))
    const acceptsImages =
      isClaudeTransport &&
      CLAUDE_IMAGE_INPUT_MATCHERS.some((matcher) => matcher.test(normalizedModel))
    return acceptsImages ? ['text', 'image'] : ['text']
  }

  function readOpenRouterModelInputModalities(raw, model) {
    if (!isPlainObject(raw) || !Array.isArray(raw.data)) return undefined
    const entry = raw.data.find((item) => isPlainObject(item) && item.id === model)
    if (!entry) return undefined
    const architecture = isPlainObject(entry.architecture) ? entry.architecture : null
    return normalizeModelInputModalities(architecture && architecture.input_modalities)
  }

  function readModelTierEntries(raw) {
    if (Array.isArray(raw)) return raw
    if (!isPlainObject(raw)) return []
    if (Array.isArray(raw.tiers)) return raw.tiers
    if (Array.isArray(raw.models)) return raw.models
    return []
  }

  function readModelTierId(item) {
    if (!isPlainObject(item)) return ''
    return String(item.tier || item.id || item.model || item.name || '').trim()
  }

  function readModelTierLabel(item) {
    if (!isPlainObject(item)) return ''
    return String(item.label || item.displayName || item.display_name || item.title || '').trim()
  }

  function readModelTierMinPlan(item) {
    if (!isPlainObject(item)) return ''
    return String(item.minPlan || item.min_plan || item.plan || '').trim()
  }

  function readModelTierAvailable(item) {
    if (!isPlainObject(item)) return true
    if (typeof item.available === 'boolean') return item.available
    if (typeof item.enabled === 'boolean') return item.enabled
    if (typeof item.disabled === 'boolean') return !item.disabled
    return true
  }

  function normalizeSnippet(value) {
    return String(value || '')
      .replace(/\s+/g, ' ')
      .trim()
  }

  function truncateText(value, maxChars) {
    return value.length > maxChars ? `${value.slice(0, maxChars)}...` : value
  }

  class AirJellyGatewayClient {
    constructor() {
      this.accessToken = ''
      this.refreshToken = ''
      this.expiresAt = 0
      this.loginPromise = null
      this.refreshPromise = null
      this.agentModelPromise = null
      this.agentModelCacheKey = ''
      this.agentModelCacheExpiresAt = 0
      this.modelTiersPromise = null
      this.modelTiersGatewayUrl = ''
      this.modelTiersCacheExpiresAt = 0
      this.embeddingInfoPromise = null
      this.embeddingInfoGatewayUrl = ''
      this.embeddingInfoCacheExpiresAt = 0
      this.openRouterModelsPromise = null
      this.openRouterModelsCacheExpiresAt = 0
      this.persistSession = true
      this.interactiveLoginAllowed = true
      this.rejectedSessionFingerprints = new Set()
      this.sessionStore = new SessionStore()
      this.signer = new GatewaySigner()
      const headlessRefreshToken = String(
        process.env.VELAROS_EVAL_AIRJELLY_REFRESH_TOKEN || ''
      ).trim()
      if (headlessRefreshToken) {
        this.refreshToken = headlessRefreshToken
        this.persistSession = false
        this.interactiveLoginAllowed = false
      }
    }

    resolveGatewayUrl(baseURL) {
      return trimGatewayUrl(baseURL)
    }

    async fetch(gatewayUrl, input, init) {
      const config = this.getRuntimeConfig(gatewayUrl)
      const token = await this.ensureAccessToken(config)
      const response = await this.fetchWithTimeout(
        'gateway request',
        input,
        this.signer.buildSignedInit(config, input, init, token)
      )

      if (response.status !== 401) return response

      const rejectedSession = this.getCurrentSession()
      this.accessToken = ''
      if (this.refreshToken) {
        const refreshedToken = await this.refreshSession(config)
        if (refreshedToken && this.isReplayableInit(init))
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
      this.rejectSession(config, rejectedSession)
      return response
    }

    async getAgentModelConfig(gatewayUrl, tier) {
      const normalizedGatewayUrl = this.resolveGatewayUrl(gatewayUrl)
      const gatewayTier = resolveGatewayTier(tier)
      const cacheKey = `${normalizedGatewayUrl}:${gatewayTier || 'auto'}`

      if (
        !this.agentModelPromise ||
        this.agentModelCacheKey !== cacheKey ||
        !this.isRuntimeConfigCacheFresh(this.agentModelCacheExpiresAt)
      ) {
        this.agentModelCacheKey = cacheKey
        this.agentModelCacheExpiresAt = this.nextRuntimeConfigCacheExpiresAt()
        this.agentModelPromise = this.fetchAgentModelConfig(
          normalizedGatewayUrl,
          gatewayTier
        ).catch(async (error) => {
          this.agentModelPromise = null
          this.agentModelCacheKey = ''
          this.agentModelCacheExpiresAt = 0
          if (!gatewayTier) throw error

          const fallbackTier = await this.resolveFallbackTier(normalizedGatewayUrl, gatewayTier)
          if (fallbackTier) return this.getAgentModelConfig(normalizedGatewayUrl, fallbackTier)
          return this.getAgentModelConfig(normalizedGatewayUrl)
        })
      }

      return this.agentModelPromise
    }

    async getModelTiers(gatewayUrl) {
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

    async getEmbeddingInfo(gatewayUrl) {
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

    clearRuntimeConfigCache() {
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

    async fetchAgentModelConfig(gatewayUrl, tier) {
      const response = await this.fetch(gatewayUrl, buildAgentModelUrl(gatewayUrl, tier), {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      })
      if (!response.ok) {
        const text = await response.text().catch(() => '')
        throw new Error(`AirJelly agent-model load failed (${response.status}): ${text}`)
      }

      const config = await response.json()
      if (!config || !config.provider || !config.model) {
        throw new Error('AirJelly agent-model response is missing provider/model')
      }

      const provider = String(config.provider)
      const model = String(config.model)
      const declaredModalities = config.inputModalities || config.input_modalities
      const normalizedDeclaredModalities = normalizeModelInputModalities(declaredModalities)
      const catalogModalities =
        !normalizedDeclaredModalities && provider === 'openrouter'
          ? await this.getOpenRouterModelInputModalities(model)
          : undefined
      return {
        provider,
        model,
        contextWindow: toPositiveInteger(config.contextWindow),
        inputModalities: resolveModelInputModalities(
          provider,
          model,
          normalizedDeclaredModalities ?? catalogModalities
        ),
        maxOutputTokens: toPositiveInteger(config.maxOutputTokens || config.max_output_tokens),
        reasoning: typeof config.reasoning === 'boolean' ? config.reasoning : undefined,
        region: typeof config.region === 'string' ? config.region : undefined,
      }
    }

    async getOpenRouterModelInputModalities(model) {
      if (
        !this.openRouterModelsPromise ||
        !this.isRuntimeConfigCacheFresh(this.openRouterModelsCacheExpiresAt)
      ) {
        this.openRouterModelsCacheExpiresAt = Date.now() + OPENROUTER_MODEL_CACHE_TTL_MS
        this.openRouterModelsPromise = this.withRequestTimeout('OpenRouter model catalog', (signal) =>
          helpers.fetch(OPENROUTER_MODELS_URL, { signal })
        )
          .then(async (response) => {
            if (!response.ok)
              throw new Error(`OpenRouter model catalog load failed (${response.status})`)
            return response.json()
          })
          .catch(() => {
            this.openRouterModelsPromise = null
            this.openRouterModelsCacheExpiresAt = 0
            return null
          })
      }
      return readOpenRouterModelInputModalities(await this.openRouterModelsPromise, model)
    }

    async fetchModelTiers(gatewayUrl) {
      const response = await this.fetch(gatewayUrl, buildModelTiersUrl(gatewayUrl), {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      })
      if (!response.ok) {
        const text = await response.text().catch(() => '')
        throw new Error(`AirJelly model-tiers load failed (${response.status}): ${text}`)
      }

      return this.normalizeModelTiers(await response.json())
    }

    normalizeModelTiers(raw) {
      const payload = isPlainObject(raw) ? raw : {}
      const tierEntries = readModelTierEntries(raw)
      const tiers = tierEntries
        .map((item) => {
          if (!isPlainObject(item)) return null
          const tier = readModelTierId(item)
          if (!TIER_IDS.has(tier)) return null
          const label = readModelTierLabel(item)
          const minPlan = readModelTierMinPlan(item)
          return {
            tier,
            label: label || getAirJellyModelLabel(tier),
            minPlan: minPlan || 'free',
            available: readModelTierAvailable(item),
          }
        })
        .filter(Boolean)

      if (!tiers.length) throw new Error('AirJelly model-tiers response is missing tiers')

      const defaultTier = resolveGatewayTier(
        payload.defaultTier || payload.default_tier || payload.default
      )
      const highestAvailableTier = resolveGatewayTier(
        payload.highestAvailableTier || payload.highest_available_tier || payload.highest
      )
      const firstAvailableTier = (tiers.find((tier) => tier.available) || tiers[0]).tier
      return {
        tiers,
        defaultTier: defaultTier || firstAvailableTier,
        highestAvailableTier: highestAvailableTier || firstAvailableTier,
      }
    }

    async resolveFallbackTier(gatewayUrl, requestedTier) {
      try {
        const modelTiers = await this.getModelTiers(gatewayUrl)
        const tier = modelTiers.tiers.find(
          (candidate) => candidate.available && candidate.tier !== requestedTier
        )
        return tier
          ? tier.tier
          : modelTiers.defaultTier !== requestedTier
            ? modelTiers.defaultTier
            : null
      } catch {
        return null
      }
    }

    async fetchEmbeddingInfo(gatewayUrl) {
      const response = await this.fetch(gatewayUrl, `${gatewayUrl}/api/ai/embedding-info`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      })
      if (!response.ok) {
        const text = await response.text().catch(() => '')
        throw new Error(`AirJelly embedding-info load failed (${response.status}): ${text}`)
      }

      const info = await response.json()
      if (!info || !info.model || !Number.isFinite(Number(info.dimensions))) {
        throw new Error('AirJelly embedding-info response is missing model/dimensions')
      }
      return { model: String(info.model), dimensions: Math.floor(Number(info.dimensions)) }
    }

    getRuntimeConfig(gatewayUrl) {
      return {
        gatewayUrl: this.resolveGatewayUrl(gatewayUrl),
        supabaseUrl: DEFAULT_SUPABASE_URL,
        supabaseAnonKey: DEFAULT_SUPABASE_ANON_KEY,
        loginPort: DEFAULT_LOGIN_PORT,
        sessionCachePath: join(helpers.host.getUserDataPath(), 'airjelly-session.json'),
        airJellyAuthStoragePath: join(getDefaultAirJellyUserDataPath(), 'supabase-auth.json'),
        clientVersion: helpers.host.getAppVersion(),
      }
    }

    async ensureAccessToken(config) {
      this.hydrateSession(config)
      if (this.isAccessTokenFresh()) return this.accessToken
      if (this.refreshToken) {
        const refreshed = await this.refreshSession(config)
        if (refreshed) return refreshed
      }
      if (!this.interactiveLoginAllowed) {
        throw new Error(
          'AirJelly headless session is unavailable: refresh token is invalid or expired.'
        )
      }
      return this.loginWithGoogle(config)
    }

    hydrateSession(config) {
      if (this.accessToken || this.refreshToken) return
      const session = this.sessionStore
        .getSessionCandidates(config)
        .find((candidate) => !this.isRejectedSession(candidate))
      if (session) this.applySession(session)
    }

    isAccessTokenFresh() {
      if (!this.accessToken) return false
      if (!this.expiresAt) return true
      return this.expiresAt > Math.floor(Date.now() / 1000) + 120
    }

    async refreshSession(config) {
      if (this.refreshPromise) return this.refreshPromise
      this.refreshPromise = this.doRefreshSession(config).finally(() => {
        this.refreshPromise = null
      })
      return this.refreshPromise
    }

    async doRefreshSession(config) {
      const response = await this.withRequestTimeout('session refresh', (signal) =>
        helpers.fetch(`${config.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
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

    async loginWithGoogle(config) {
      if (this.loginPromise) return this.loginPromise
      this.loginPromise = this.doLoginWithGoogle(config).finally(() => {
        this.loginPromise = null
      })
      return this.loginPromise
    }

    async doLoginWithGoogle(config) {
      const codeVerifier = randomBytes(64).toString('base64url')
      const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url')
      const redirectTo = `http://localhost:${config.loginPort}/callback`
      const authUrl = new URL(`${config.supabaseUrl}/auth/v1/authorize`)
      authUrl.searchParams.set('provider', 'google')
      authUrl.searchParams.set('redirect_to', redirectTo)
      authUrl.searchParams.set('code_challenge', codeChallenge)
      authUrl.searchParams.set('code_challenge_method', 's256')

      const code = await this.waitForOAuthCode(config.loginPort, String(authUrl))
      const response = await this.withRequestTimeout('pkce token exchange', (signal) =>
        helpers.fetch(`${config.supabaseUrl}/auth/v1/token?grant_type=pkce`, {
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
        throw new Error(`AirJelly Google login token exchange failed (${response.status}): ${text}`)
      }

      const session = await response.json()
      if (!isPlainObject(session)) throw new Error('AirJelly Google login returned invalid session')
      this.applySession(this.sessionStore.rememberSession(config, session, this.refreshToken))
      return this.accessToken
    }

    waitForOAuthCode(port, authUrl) {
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
            res.end(`<h1>AirJelly login failed</h1><p>${escapeHtml(error)}</p>`)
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
            reject(new Error('Timed out waiting for AirJelly Google login'))
          },
          5 * 60 * 1000
        )
        const cleanup = () => {
          clearTimeout(timeout)
          server.close()
        }
        server.once('error', (error) => {
          cleanup()
          reject(error)
        })
        server.listen(port, 'localhost', () => {
          helpers.host.openExternal(authUrl)
        })
      })
    }

    async fetchWithTimeout(label, input, init) {
      return this.withRequestTimeout(label, (signal) => {
        const merged = mergeFetchSignals(init, signal)
        return helpers.fetch(input, merged.init).finally(merged.cleanup)
      })
    }

    async withRequestTimeout(label, task) {
      const controller = new AbortController()
      const timeout = setTimeout(
        () => controller.abort(new Error(`AirJelly ${label} timed out`)),
        DEFAULT_REQUEST_TIMEOUT_MS
      )
      try {
        return await task(controller.signal)
      } finally {
        clearTimeout(timeout)
      }
    }

    isRuntimeConfigCacheFresh(expiresAt) {
      return expiresAt > Date.now()
    }

    nextRuntimeConfigCacheExpiresAt() {
      return Date.now() + DEFAULT_CONFIG_CACHE_TTL_MS
    }

    applySession(session) {
      this.setSessionFields(session.access_token, session.refresh_token, session.expires_at)
    }

    setSessionFields(accessToken, refreshToken, expiresAt) {
      const changed =
        this.accessToken !== accessToken ||
        this.refreshToken !== refreshToken ||
        this.expiresAt !== expiresAt
      this.accessToken = accessToken
      this.refreshToken = refreshToken
      this.expiresAt = expiresAt
      if (changed) this.clearRuntimeConfigCache()
    }

    getCurrentSession() {
      if (!this.accessToken && !this.refreshToken) return null
      return {
        access_token: this.accessToken,
        refresh_token: this.refreshToken,
        expires_at: this.expiresAt,
      }
    }

    rejectSession(config, session) {
      if (!session) return
      this.rejectedSessionFingerprints.add(this.getSessionFingerprint(session))
      this.sessionStore.forgetSession(config, session)
      this.setSessionFields('', '', 0)
      this.clearRuntimeConfigCache()
    }

    isRejectedSession(session) {
      return this.rejectedSessionFingerprints.has(this.getSessionFingerprint(session))
    }

    getSessionFingerprint(session) {
      return createHash('sha256')
        .update(`${session.access_token}\n${session.refresh_token}`)
        .digest('hex')
    }

    isReplayableInit(init) {
      if (!init) return true
      if (init.bodyFactory) return true
      const body = init.body
      if (body == null || typeof body === 'string') return true
      if (
        body instanceof URLSearchParams ||
        body instanceof ArrayBuffer ||
        ArrayBuffer.isView(body)
      )
        return true
      return false
    }

    cloneInitForReplay(init) {
      if (!init || !init.bodyFactory) return init
      return { ...init, body: init.bodyFactory() }
    }
  }

  class SessionStore {
    getSessionCandidates(config) {
      return [
        this.readSessionFile(config.sessionCachePath),
        this.readSessionFile(config.airJellyAuthStoragePath),
      ].filter(Boolean)
    }

    forgetSession(config, session) {
      const cached = this.readSessionFile(config.sessionCachePath)
      if (!cached || !this.isSameSession(cached, session)) return
      try {
        unlinkSync(config.sessionCachePath)
      } catch {
        // Best effort only.
      }
    }

    normalizeAuthResponse(session, previousRefreshToken) {
      const accessToken = unwrapBearer(session.access_token)
      const refreshToken = String(session.refresh_token || '').trim()
      if (!accessToken) throw new Error('AirJelly login did not return an access token')
      return {
        access_token: accessToken,
        refresh_token: refreshToken || previousRefreshToken,
        expires_at: this.resolveAuthExpiresAt(session),
      }
    }

    rememberSession(config, session, previousRefreshToken) {
      const nextSession = this.normalizeAuthResponse(session, previousRefreshToken)
      try {
        mkdirSync(dirname(config.sessionCachePath), { recursive: true })
        writeFileSync(
          config.sessionCachePath,
          JSON.stringify({ ...nextSession, saved_at: Math.floor(Date.now() / 1000) }, null, 2),
          { mode: 0o600 }
        )
      } catch {
        // In-memory session is still valid if persistence fails.
      }
      return nextSession
    }

    readSessionFile(path) {
      if (!path || !existsSync(path)) return null
      try {
        const raw = JSON.parse(readFileSync(path, 'utf8'))
        const direct = this.normalizeSession(raw)
        if (direct) return direct
        if (raw && typeof raw === 'object') {
          for (const value of Object.values(raw)) {
            const nested = this.normalizeSession(value)
            if (nested) return nested
          }
        }
      } catch {
        return null
      }
      return null
    }

    normalizeSession(value) {
      if (!value) return null
      if (typeof value === 'string') {
        try {
          return this.normalizeSession(JSON.parse(value))
        } catch {
          return null
        }
      }
      if (!isPlainObject(value)) return null
      const candidate = value.currentSession || value.session || value
      if (!isPlainObject(candidate)) return null
      const accessToken = unwrapBearer(candidate.access_token)
      const refreshToken = String(candidate.refresh_token || '').trim()
      if (!accessToken && !refreshToken) return null
      return {
        access_token: accessToken,
        refresh_token: refreshToken,
        expires_at: this.resolveCachedExpiresAt(candidate.expires_at, accessToken),
      }
    }

    resolveAuthExpiresAt(session) {
      return (
        toPositiveInteger(session.expires_at) ||
        Math.floor(Date.now() / 1000) + (toPositiveInteger(session.expires_in) || 3600)
      )
    }

    resolveCachedExpiresAt(value, accessToken) {
      return toPositiveInteger(value) || (accessToken ? 1 : 0)
    }

    isSameSession(left, right) {
      return left.access_token === right.access_token && left.refresh_token === right.refresh_token
    }
  }

  class GatewaySigner {
    constructor() {
      this.secret = null
    }

    buildSignedInit(config, input, init, token) {
      const url = getRequestUrl(input)
      const method = (init && init.method) || (input instanceof Request ? input.method : 'GET')
      const headers = new Headers(
        (init && init.headers) || (input instanceof Request ? input.headers : undefined)
      )
      for (const key of Array.from(headers.keys())) {
        const lower = key.toLowerCase()
        if (lower === 'authorization' || lower === 'user-agent' || lower.startsWith('x-airjelly-'))
          headers.delete(key)
      }
      headers.set('Authorization', `Bearer ${token}`)
      headers.set('User-Agent', `AirJelly/${config.clientVersion} (${process.platform})`)
      for (const [key, value] of Object.entries(this.buildSignatureHeaders(method, url)))
        headers.set(key, value)
      return { ...init, headers }
    }

    buildSignatureHeaders(method, url) {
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

    getSecret() {
      if (this.secret) return this.secret
      const partA = xorBuffers(
        Buffer.from(SIGNING_PARTS.partA, 'base64'),
        Buffer.from(SIGNING_PARTS.maskA, 'base64')
      )
      const partB = xorBuffers(
        Buffer.from(SIGNING_PARTS.partB, 'base64'),
        Buffer.from(SIGNING_PARTS.maskB, 'base64')
      )
      this.secret = Buffer.concat([partA, partB])
      return this.secret
    }
  }

  class DynamicAirJellyLanguageModel {
    constructor(gatewayUrl, thinkingDepth, reasoningLevel, gatewayTier, resolvedConfig) {
      this.specificationVersion = 'v3'
      this.provider = 'airjelly'
      this.modelId = 'airjelly/agent-model'
      this.supportedUrls = {}
      this.gatewayUrl = gatewayUrl
      this.thinkingDepth = thinkingDepth
      this.reasoningLevel = reasoningLevel
      this.gatewayTier = gatewayTier
      this.resolvedConfig = resolvedConfig
    }

    async doGenerate(options) {
      const { model, config } = await this.resolveModel()
      return model.doGenerate(this.applyRuntimeOptions(options, config))
    }

    async doStream(options) {
      const { model, config } = await this.resolveModel()
      return model.doStream(this.applyRuntimeOptions(options, config))
    }

    async resolveModel() {
      const usableConfig =
        this.resolvedConfig && this.resolvedConfig.provider !== 'airjelly'
          ? this.resolvedConfig
          : null
      const config =
        usableConfig || (await client.getAgentModelConfig(this.gatewayUrl, this.gatewayTier))
      const runtimeConfig = {
        ...config,
        thinkingDepth: this.thinkingDepth,
        reasoningLevel: this.reasoningLevel,
      }
      return {
        model: this.createProviderModel(runtimeConfig),
        config: runtimeConfig,
      }
    }

    applyRuntimeOptions(options, config) {
      const reasoningOptions = createReasoningProviderOptions(config)
      const gatewayMaxOutputTokens = resolveMaxOutputTokens(config)
      const requestMaxOutputTokens = toPositiveInteger(options && options.maxOutputTokens)
      const maxOutputTokens =
        gatewayMaxOutputTokens && requestMaxOutputTokens
          ? Math.min(gatewayMaxOutputTokens, requestMaxOutputTokens)
          : requestMaxOutputTokens || gatewayMaxOutputTokens
      if (!reasoningOptions && !maxOutputTokens) return options
      return {
        ...options,
        maxOutputTokens,
        providerOptions: reasoningOptions
          ? mergeProviderOptions(options && options.providerOptions, reasoningOptions)
          : options.providerOptions,
      }
    }

    createProviderModel(config) {
      const gatewayFetch = (input, init) =>
        client.fetch(this.gatewayUrl, input, applyOpenRouterReasoningRequestBody(init, config))
      switch (config.provider) {
        case 'openrouter':
        case 'openai':
        case 'deepseek':
        case 'local':
        case 'volc':
          return helpers
            .createOpenAI({
              apiKey: 'airjelly-dev',
              baseURL: `${this.gatewayUrl}/proxy/${config.provider}`,
              name: `airjelly.${config.provider}`,
              fetch: gatewayFetch,
            })
            .chat(config.model)
        case 'anthropic':
          return helpers.createAnthropic({
            apiKey: 'airjelly-dev',
            baseURL: `${this.gatewayUrl}/proxy/anthropic/v1`,
            name: 'airjelly.anthropic',
            fetch: gatewayFetch,
          })(config.model)
        case 'bedrock':
          return helpers.createAnthropic({
            apiKey: 'airjelly-dev',
            baseURL: `${this.gatewayUrl}/bridge/bedrock/v1`,
            name: 'airjelly.bedrock',
            fetch: gatewayFetch,
          })(config.model)
        case 'google':
          return helpers.createGoogleGenerativeAI({
            apiKey: 'airjelly-dev',
            baseURL: `${this.gatewayUrl}/proxy/google/v1beta`,
            name: 'airjelly.google',
            fetch: gatewayFetch,
          })(config.model)
        case 'vertex':
          return helpers.createGoogleGenerativeAI({
            apiKey: 'airjelly-dev',
            baseURL: `${this.gatewayUrl}/proxy/vertex/v1beta`,
            name: 'airjelly.vertex',
            fetch: gatewayFetch,
          })(config.model)
        default:
          throw new Error(`AirJelly Gateway returned unknown provider: ${config.provider}`)
      }
    }
  }

  function createReasoningProviderOptions(config) {
    if (!shouldEnableReasoning(config)) return null
    const maxOutputTokens = resolveMaxOutputTokens(config)
    switch (config.provider) {
      case 'anthropic':
      case 'bedrock': {
        const options = createAnthropicReasoningOptions(config, maxOutputTokens)
        return { anthropic: options, airjelly: options }
      }
      case 'google':
      case 'vertex': {
        const options = {
          thinkingConfig: {
            includeThoughts: true,
            thinkingBudget: helpers.reasoning.resolveReasoningBudget(
              maxOutputTokens,
              config.reasoningLevel,
              config.thinkingDepth
            ),
          },
        }
        return { google: options, vertex: options }
      }
      case 'openai':
      case 'deepseek':
      case 'volc':
      case 'local': {
        const options = {
          reasoningEffort: helpers.reasoning.resolveReasoningEffort(
            config.reasoningLevel,
            config.thinkingDepth
          ),
        }
        return { openai: options, airjelly: options }
      }
      default:
        return null
    }
  }

  function createAnthropicReasoningOptions(config, maxOutputTokens) {
    if (CLAUDE_ADAPTIVE_THINKING_MATCHERS.some((matcher) => matcher.test(config.model)))
      return {
        sendReasoning: true,
        thinking: { type: 'adaptive', display: 'summarized' },
        effort: helpers.reasoning.resolveReasoningEffort(
          config.reasoningLevel,
          config.thinkingDepth
        ),
      }

    return {
      sendReasoning: true,
      thinking: {
        type: 'enabled',
        budgetTokens: helpers.reasoning.resolveReasoningBudget(
          maxOutputTokens,
          config.reasoningLevel,
          config.thinkingDepth
        ),
      },
    }
  }

  function shouldEnableReasoning(config) {
    if (helpers.reasoning.isReasoningDisabledByLevel(config.reasoningLevel)) return false
    if (typeof config.reasoning === 'boolean') return config.reasoning
    const matchers = REASONING_MATCHERS[config.provider]
    return Boolean(matchers && matchers.some((matcher) => matcher.test(config.model)))
  }

  function applyOpenRouterReasoningRequestBody(init, config) {
    if (config.provider !== 'openrouter' || !shouldEnableReasoning(config)) return init
    const rawBody = init && init.body
    if (typeof rawBody !== 'string') return init
    try {
      const body = JSON.parse(rawBody)
      if (!isPlainObject(body)) return init
      return {
        ...init,
        body: JSON.stringify({
          ...body,
          reasoning: helpers.reasoning.mergeOpenRouterReasoning(
            body.reasoning,
            config.thinkingDepth,
            config.reasoningLevel
          ),
        }),
      }
    } catch {
      return init
    }
  }

  function resolveMaxOutputTokens(config) {
    const explicit = toPositiveInteger(config.maxOutputTokens)
    if (!explicit) return undefined
    const contextLimit = toPositiveInteger(config.contextWindow)
    const contextBounded = contextLimit
      ? Math.min(explicit, Math.max(1, contextLimit - 1))
      : explicit
    return Math.min(contextBounded, MAX_OUTPUT_TOKENS_HARD_LIMIT)
  }

  function mergeProviderOptions(existing, next) {
    const merged = { ...(existing || {}) }
    for (const [key, value] of Object.entries(next)) {
      const current = merged[key]
      merged[key] =
        isPlainObject(current) && isPlainObject(value) ? { ...current, ...value } : value
    }
    return merged
  }

  function resolveContextModel(provider, model) {
    const normalized = String(model || '').trim()
    if (!normalized) return AUTO_MODEL_ID
    if (normalized.includes('/')) return normalized
    const prefix = resolveOpenRouterProviderPrefix(provider)
    return prefix ? `${prefix}/${normalized}` : normalized
  }

  function resolveOpenRouterProviderPrefix(provider) {
    switch (
      String(provider || '')
        .trim()
        .toLowerCase()
    ) {
      case 'anthropic':
      case 'bedrock':
        return 'anthropic'
      case 'deepseek':
        return 'deepseek'
      case 'google':
      case 'vertex':
        return 'google'
      case 'openai':
        return 'openai'
      default:
        return null
    }
  }

  function resolveRuntimeContextWindow(config, contextModel) {
    return (
      toPositiveInteger(config.contextWindow) ||
      (contextModel === AUTO_MODEL_ID ? AUTO_FALLBACK_CONTEXT_WINDOW : AUTO_FALLBACK_CONTEXT_WINDOW)
    )
  }

  function mergeFetchSignals(init, timeoutSignal) {
    if (!init || !init.signal)
      return { init: { ...init, signal: timeoutSignal }, cleanup: () => undefined }
    const controller = new AbortController()
    const abortFrom = (signal) => {
      if (!controller.signal.aborted) controller.abort(signal.reason)
    }
    const timeoutAbort = () => abortFrom(timeoutSignal)
    const existingAbort = () => abortFrom(init.signal)
    timeoutSignal.addEventListener('abort', timeoutAbort, { once: true })
    init.signal.addEventListener('abort', existingAbort, { once: true })
    if (timeoutSignal.aborted) abortFrom(timeoutSignal)
    if (init.signal.aborted) abortFrom(init.signal)
    return {
      init: { ...init, signal: controller.signal },
      cleanup: () => {
        timeoutSignal.removeEventListener('abort', timeoutAbort)
        init.signal.removeEventListener('abort', existingAbort)
      },
    }
  }

  function getDefaultAirJellyUserDataPath() {
    const home = homedir()
    if (process.platform === 'darwin') return join(home, 'Library/Application Support/AirJelly')
    if (process.platform === 'win32')
      return join(process.env.APPDATA || join(home, 'AppData/Roaming'), 'AirJelly')
    return join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'AirJelly')
  }

  function getRequestUrl(input) {
    if (typeof input === 'string') return input
    if (input instanceof URL) return input.href
    return input.url
  }

  function xorBuffers(a, b) {
    const result = Buffer.alloc(a.length)
    for (let index = 0; index < a.length; index += 1) result[index] = a[index] ^ b[index]
    return result
  }

  function unwrapBearer(value) {
    return String(value || '')
      .trim()
      .replace(/^Bearer\s+/i, '')
      .trim()
  }

  function isPlainObject(value) {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value))
  }

  function toPositiveInteger(value) {
    const number = Number(value)
    return Number.isFinite(number) && number > 0 ? Math.floor(number) : undefined
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => {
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

  function openExternalFallback(url) {
    if (process.platform === 'darwin')
      return spawn('open', [url], { detached: true, stdio: 'ignore' }).unref()
    if (process.platform === 'win32')
      return spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref()
    return spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
  }

  const originalOpenExternal = helpers.host.openExternal
  helpers.host.openExternal = async (url) => {
    try {
      await originalOpenExternal(url)
    } catch {
      openExternalFallback(url)
    }
  }

  const client = new AirJellyGatewayClient()

  return {
    manifest: {
      id: 'airjelly',
      label: 'AirJelly',
      description: '由本地注入脚本提供的模型与认证服务。',
      defaultBaseURL: DEFAULT_GATEWAY_URL,
      defaultApiKey: 'airjelly-managed',
      apiKeyOptional: true,
      baseURLConfigurable: true,
      enabledByDefault: true,
      defaultModel: DEFAULT_CHAT_MODEL_ID,
      models: [AUTO_MODEL_ID, ...TIER_IDS].map((id) => ({
        id,
        label: getAirJellyModelLabel(id),
        contextWindow: AUTO_FALLBACK_CONTEXT_WINDOW,
        available: true,
      })),
      embeddingModel: DEFAULT_EMBEDDING_MODEL_ID,
      embeddingModelLocked: true,
      inlineCompletionModel: 'lite',
    },

    async validate({ baseURL }) {
      await client.getAgentModelConfig(client.resolveGatewayUrl(baseURL))
    },

    async listModels({ baseURL, purpose }) {
      if (purpose === 'embedding')
        return [
          {
            id: DEFAULT_EMBEDDING_MODEL_ID,
            label: 'AirJelly Default Embedding',
            available: true,
          },
        ]

      const gatewayUrl = client.resolveGatewayUrl(baseURL)
      const tierList = await client.getModelTiers(gatewayUrl)
      return [
        {
          id: AUTO_MODEL_ID,
          label: getAirJellyModelLabel(AUTO_MODEL_ID),
          contextWindow: AUTO_FALLBACK_CONTEXT_WINDOW,
          available: true,
        },
        ...tierList.tiers.map((tier) => ({
          id: tier.tier,
          label: tier.label || getAirJellyModelLabel(tier.tier),
          contextWindow: AUTO_FALLBACK_CONTEXT_WINDOW,
          available: tier.available,
          minPlan: tier.minPlan,
        })),
      ]
    },

    async resolveRuntimeMetadata({ baseURL, model }) {
      const gatewayUrl = client.resolveGatewayUrl(baseURL)
      const gatewayTier = resolveGatewayTier(model)
      const config = await client.getAgentModelConfig(gatewayUrl, gatewayTier)
      const contextModel = resolveContextModel(config.provider, config.model)
      return {
        model,
        providerModel: contextModel,
        contextWindow: resolveRuntimeContextWindow(config, contextModel),
        inputModalities: config.inputModalities,
        config,
      }
    },

    createLanguageModelFactory({ config, runtimeMetadata }) {
      const gatewayUrl = client.resolveGatewayUrl(config.baseURL)
      return (modelId) =>
        new DynamicAirJellyLanguageModel(
          gatewayUrl,
          config.thinkingDepth,
          config.reasoningLevel,
          resolveGatewayTier(modelId),
          runtimeMetadata && runtimeMetadata.config
        )
    },

    createEmbeddingRequest({ config, model, texts }) {
      const gatewayUrl = client.resolveGatewayUrl(config.baseURL)
      const embeddingModel = resolveEmbeddingModel(model)
      const url = `${gatewayUrl}/api/ai/embedding`
      return {
        url,
        headers: {},
        body: { model: embeddingModel, texts },
        execute: async () => {
          await client.getEmbeddingInfo(gatewayUrl)
          const response = await client.fetch(gatewayUrl, url, {
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ texts }),
          })
          if (!response.ok) {
            const text = await response.text().catch(() => '')
            throw new Error(
              `AirJelly embedding request failed: ${response.status} ${response.statusText}${text ? ` - ${text}` : ''}`
            )
          }
          return response.json()
        },
      }
    },

    async fetchTavily({ path, body, signal }) {
      const gatewayUrl = client.resolveGatewayUrl()
      const response = await client.fetch(gatewayUrl, `${gatewayUrl}${path}`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal,
      })
      if (!response.ok) {
        const text = await response.text().catch(() => '')
        const detail = text ? `: ${truncateText(normalizeSnippet(text), ERROR_BODY_MAX_CHARS)}` : ''
        throw new Error(`AirJelly Tavily request failed (${response.status})${detail}`)
      }
      return response.json()
    },
  }
}
