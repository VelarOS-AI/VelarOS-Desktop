#!/usr/bin/env node
import { createHmac, randomBytes, randomUUID, createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir, platform } from 'node:os'

const DEFAULT_PORT = 39391
const DEFAULT_LOGIN_PORT = 19877
const DEFAULT_AIRJELLY_ROOT = '/Users/mac/Airjelly'
const DEFAULT_VELAROS_ROOT = '/Users/mac/VelarOS-Desktop'
const DEFAULT_GATEWAY_URL = 'https://airjelly-server-production.up.railway.app'
const DEFAULT_SUPABASE_URL = 'https://cmxoaabrzxxchikydykw.supabase.co'
const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_i5GnvmS6bGltpHPmShIwbw_4OWoRLPb'
const DEFAULT_AIRJELLY_USER_DATA = join(homedir(), 'Library/Application Support/AirJelly')
const DEFAULT_SESSION_CACHE = join(
  homedir(),
  'Library/Application Support/VelarOS-Desktop/airjelly-dev-session.json'
)

const EMBEDDED_GATEWAY_SIGNING_PARTS = {
  partA: 'AibHvxIkZd9nk862Kf4IeQ==',
  maskA: '8f+i4z7pYwndR8RL8DCWDw==',
  partB: 'T1ckQcccxJ9hx4r5Q4tIOw==',
  maskB: 'ToNZbMr5SwilRx+PK0MSIQ==',
}

const STATIC_MODELS = [
  'openrouter/auto',

  '~anthropic/claude-sonnet-latest',
  '~anthropic/claude-opus-latest',
  '~anthropic/claude-haiku-latest',
  'anthropic/claude-opus-4.7',
  'anthropic/claude-opus-4.6',
  'anthropic/claude-opus-4.6-fast',
  'anthropic/claude-sonnet-4.6',
  'anthropic/claude-opus-4.5',
  'anthropic/claude-sonnet-4.5',

  '~openai/gpt-latest',
  '~openai/gpt-mini-latest',
  'openai/gpt-5.5-pro',
  'openai/gpt-5.5',
  'openai/gpt-5.4-pro',
  'openai/gpt-5.4',
  'openai/gpt-5.4-mini',
  'openai/gpt-5.3-codex',
  'openai/gpt-5.3-chat',
  'openai/o3-pro',
  'openai/o3',
  'openai/o4-mini-high',

  '~google/gemini-pro-latest',
  '~google/gemini-flash-latest',
  'google/gemini-3.1-pro-preview',
  'google/gemini-3.1-pro-preview-customtools',
  'google/gemini-3.1-flash-lite-preview',
  'google/gemini-3-flash-preview',
  'google/gemini-2.5-pro',
  'google/gemini-2.5-flash',

  'deepseek/deepseek-v4-pro',
  'deepseek/deepseek-v4-flash',
  'deepseek/deepseek-v3.2-speciale',
  'deepseek/deepseek-v3.2',
  'deepseek/deepseek-r1-0528',
  'deepseek/deepseek-r1',

  'x-ai/grok-4.20-multi-agent',
  'x-ai/grok-4.20',
  'x-ai/grok-4.1-fast',
  'x-ai/grok-code-fast-1',
  'x-ai/grok-4',

  'qwen/qwen3.6-max-preview',
  'qwen/qwen3.6-plus',
  'qwen/qwen3.5-plus-20260420',
  'qwen/qwen3-max-thinking',
  'qwen/qwen3-coder-next',
  'qwen/qwen3.6-flash',

  '~moonshotai/kimi-latest',
  'moonshotai/kimi-k2.6',
  'moonshotai/kimi-k2.5',
  'moonshotai/kimi-k2-thinking',

  'z-ai/glm-5.1',
  'z-ai/glm-5-turbo',
  'z-ai/glm-5',
  'z-ai/glm-4.6',

  'mistralai/mistral-large-2512',
  'mistralai/mistral-medium-3.1',
  'mistralai/codestral-2508',
  'mistralai/devstral-2512',
  'mistralai/mistral-small-2603',

  'meta-llama/llama-4-maverick',
  'meta-llama/llama-4-scout',
  'meta-llama/llama-3.3-70b-instruct',

  'minimax/minimax-m2.7',
  'minimax/minimax-m2.5',
  'minimax/minimax-m1',

  'perplexity/sonar-pro-search',
  'perplexity/sonar-reasoning-pro',
  'perplexity/sonar-deep-research',

  'amazon/nova-premier-v1',
  'amazon/nova-pro-v1',
  'amazon/nova-2-lite-v1',

  'cohere/command-a',
  'ai21/jamba-large-1.7',
]

const env = loadMergedEnv()
const state = {
  accessToken: '',
  refreshToken: '',
  expiresAt: 0,
  loginPromise: null,
  refreshPromise: null,
}

function loadMergedEnv() {
  const airJellyRoot = process.env.AIRJELLY_ROOT || DEFAULT_AIRJELLY_ROOT
  const velarosRoot = process.env.VELAROS_ROOT || DEFAULT_VELAROS_ROOT
  return {
    ...parseEnvFile(join(velarosRoot, '.env')),
    ...parseEnvFile(join(velarosRoot, '.env.local')),
    ...parseEnvFile(join(airJellyRoot, '.env')),
    ...parseEnvFile(join(airJellyRoot, 'server/.env')),
    ...process.env,
    AIRJELLY_ROOT: airJellyRoot,
    VELAROS_ROOT: velarosRoot,
  }
}

function parseEnvFile(path) {
  if (!existsSync(path)) return {}
  const parsed = {}
  const text = readFileSync(path, 'utf8')

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/)
    if (!match) continue
    parsed[match[1]] = unquoteEnvValue(match[2].trim())
  }

  return parsed
}

function unquoteEnvValue(value) {
  const commentIndex = value.search(/\s+#/)
  const withoutComment = commentIndex >= 0 ? value.slice(0, commentIndex).trim() : value

  if (
    (withoutComment.startsWith('"') && withoutComment.endsWith('"')) ||
    (withoutComment.startsWith("'") && withoutComment.endsWith("'"))
  ) {
    return withoutComment.slice(1, -1)
  }

  return withoutComment
}

function getConfig() {
  const gatewayUrl = trimTrailingSlash(
    env.AIRJELLY_GATEWAY_URL || env.AI_GATEWAY_URL || DEFAULT_GATEWAY_URL
  )
  const provider = env.AIRJELLY_UPSTREAM_PROVIDER || 'openrouter'
  const port = readPositiveInt(env.AIRJELLY_DEV_PORT, DEFAULT_PORT)
  const loginPort = readPositiveInt(env.AIRJELLY_LOGIN_PORT, DEFAULT_LOGIN_PORT)
  const supabaseUrl = trimTrailingSlash(
    env.AIRJELLY_SUPABASE_URL || env.SUPABASE_URL || DEFAULT_SUPABASE_URL
  )
  const supabaseAnonKey =
    env.AIRJELLY_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY
  const userDataDir = env.AIRJELLY_USER_DATA || DEFAULT_AIRJELLY_USER_DATA
  const hmacSecret = resolveGatewayHmacSecret(env)

  return {
    gatewayUrl,
    provider,
    port,
    loginPort,
    supabaseUrl,
    supabaseAnonKey,
    hmacSecretKey: hmacSecret.key,
    hmacSecretSource: hmacSecret.source,
    sessionCachePath: env.AIRJELLY_DEV_SESSION_CACHE || DEFAULT_SESSION_CACHE,
    airJellyAuthStoragePath:
      env.AIRJELLY_AUTH_STORAGE_PATH || join(userDataDir, 'supabase-auth.json'),
    clientVersion: env.AIRJELLY_CLIENT_VERSION || '1.0.1',
  }
}

function resolveGatewayHmacSecret(env) {
  const explicitHex = env.AIRJELLY_HMAC_SECRET_HEX || env.GATEWAY_HMAC_SECRET || ''
  if (explicitHex.trim()) {
    return {
      key: parseHexSecret(explicitHex, 'AIRJELLY_HMAC_SECRET_HEX'),
      source: 'env',
    }
  }

  const embeddedKey = readEmbeddedGatewaySecret()
  if (embeddedKey) {
    return {
      key: embeddedKey,
      source: 'embedded',
    }
  }

  const sourcePath =
    env.AIRJELLY_GATEWAY_SIGN_SOURCE ||
    join(env.AIRJELLY_ROOT || DEFAULT_AIRJELLY_ROOT, 'src/main/utils/gatewaySign.ts')
  const sourceKey = readAirJellyClientGatewaySecret(sourcePath)

  return {
    key: sourceKey,
    source: sourceKey ? sourcePath : '',
  }
}

function parseHexSecret(value, label) {
  const trimmed = String(value || '').trim()
  if (!/^[0-9a-f]+$/i.test(trimmed) || trimmed.length % 2 !== 0) {
    throw new Error(`${label} must be an even-length hex string.`)
  }
  return Buffer.from(trimmed, 'hex')
}

function readEmbeddedGatewaySecret() {
  return decodeGatewaySecretParts(EMBEDDED_GATEWAY_SIGNING_PARTS)
}

function readAirJellyClientGatewaySecret(sourcePath) {
  if (!sourcePath || !existsSync(sourcePath)) return null

  try {
    const source = readFileSync(sourcePath, 'utf8')
    const readConst = (name) => {
      const match = source.match(new RegExp(`const\\s+${name}\\s*=\\s*['"]([^'"]+)['"]`))
      return match?.[1] || ''
    }

    return decodeGatewaySecretParts({
      partA: readConst('PART_A'),
      maskA: readConst('MASK_A'),
      partB: readConst('PART_B'),
      maskB: readConst('MASK_B'),
    })
  } catch {
    return null
  }
}

function decodeGatewaySecretParts(parts) {
  const partA = xorBuffers(Buffer.from(parts.partA, 'base64'), Buffer.from(parts.maskA, 'base64'))
  const partB = xorBuffers(Buffer.from(parts.partB, 'base64'), Buffer.from(parts.maskB, 'base64'))

  if (!partA.length || !partB.length) return null
  return Buffer.concat([partA, partB])
}

function xorBuffers(a, b) {
  if (a.length !== b.length) return Buffer.alloc(0)

  const result = Buffer.alloc(a.length)
  for (let index = 0; index < a.length; index += 1) {
    result[index] = a[index] ^ b[index]
  }
  return result
}

function readPositiveInt(value, fallback) {
  const parsed = Number.parseInt(String(value || ''), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function trimTrailingSlash(value) {
  return value.endsWith('/') ? value.slice(0, -1) : value
}

function getSessionCandidates(config) {
  return [
    readSessionFile(config.sessionCachePath),
    readSessionFile(config.airJellyAuthStoragePath),
  ].filter(Boolean)
}

function readSessionFile(path) {
  if (!path || !existsSync(path)) return null

  try {
    const raw = JSON.parse(readFileSync(path, 'utf8'))
    const direct = normalizeSession(raw)
    if (direct) return direct

    for (const value of Object.values(raw)) {
      const nested = normalizeSession(value)
      if (nested) return nested
    }
  } catch {
    return null
  }

  return null
}

function normalizeSession(value) {
  if (!value) return null

  if (typeof value === 'string') {
    try {
      return normalizeSession(JSON.parse(value))
    } catch {
      return null
    }
  }

  if (typeof value !== 'object') return null

  const candidate = value.currentSession || value.session || value
  const accessToken = unwrapBearer(candidate.access_token)
  const refreshToken = String(candidate.refresh_token || '').trim()

  if (!accessToken && !refreshToken) return null

  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_at: Number(candidate.expires_at || 0),
  }
}

function unwrapBearer(value) {
  return String(value || '')
    .trim()
    .replace(/^Bearer\s+/i, '')
    .trim()
}

function saveSession(config, session) {
  mkdirSync(dirname(config.sessionCachePath), { recursive: true })
  writeFileSync(
    config.sessionCachePath,
    JSON.stringify(
      {
        access_token: session.access_token,
        refresh_token: session.refresh_token,
        expires_at: session.expires_at,
        saved_at: Math.floor(Date.now() / 1000),
      },
      null,
      2
    ),
    { mode: 0o600 }
  )
}

function hydrateSession(config) {
  if (state.accessToken || state.refreshToken) return
  const session = getSessionCandidates(config)[0]
  if (!session) return

  state.accessToken = session.access_token || ''
  state.refreshToken = session.refresh_token || ''
  state.expiresAt = Number(session.expires_at || 0)
}

async function ensureAccessToken(config) {
  hydrateSession(config)

  if (isAccessTokenFresh()) {
    return state.accessToken
  }

  if (state.refreshToken) {
    const refreshed = await refreshSession(config)
    if (refreshed) return refreshed
  }

  return loginWithGoogle(config)
}

function isAccessTokenFresh() {
  if (!state.accessToken) return false
  if (!state.expiresAt) return true
  return state.expiresAt > Math.floor(Date.now() / 1000) + 120
}

async function refreshSession(config) {
  if (state.refreshPromise) return state.refreshPromise

  state.refreshPromise = doRefreshSession(config).finally(() => {
    state.refreshPromise = null
  })

  return state.refreshPromise
}

async function doRefreshSession(config) {
  assertSupabaseConfig(config)
  const response = await fetch(`${config.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: {
      apikey: config.supabaseAnonKey,
      Authorization: `Bearer ${config.supabaseAnonKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ refresh_token: state.refreshToken }),
  })

  if (!response.ok) {
    state.accessToken = ''
    state.refreshToken = ''
    state.expiresAt = 0
    return ''
  }

  const session = await response.json()
  rememberSession(config, session)
  return state.accessToken
}

async function loginWithGoogle(config) {
  if (state.loginPromise) return state.loginPromise

  state.loginPromise = doLoginWithGoogle(config).finally(() => {
    state.loginPromise = null
  })

  return state.loginPromise
}

async function doLoginWithGoogle(config) {
  assertSupabaseConfig(config)
  const codeVerifier = randomBase64Url(64)
  const codeChallenge = sha256Base64Url(codeVerifier)
  const redirectTo = `http://localhost:${config.loginPort}/callback`
  const authUrl = new URL(`${config.supabaseUrl}/auth/v1/authorize`)
  authUrl.searchParams.set('provider', 'google')
  authUrl.searchParams.set('redirect_to', redirectTo)
  authUrl.searchParams.set('code_challenge', codeChallenge)
  authUrl.searchParams.set('code_challenge_method', 's256')

  const code = await waitForOAuthCode(config.loginPort, String(authUrl))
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
    throw new Error(`Supabase OAuth token exchange failed (${response.status}): ${text}`)
  }

  const session = await response.json()
  rememberSession(config, session)
  return state.accessToken
}

function rememberSession(config, session) {
  const accessToken = unwrapBearer(session.access_token)
  const refreshToken = String(session.refresh_token || '').trim()

  if (!accessToken) {
    throw new Error('Supabase returned no access token')
  }

  state.accessToken = accessToken
  state.refreshToken = refreshToken || state.refreshToken
  state.expiresAt =
    Number(session.expires_at || 0) ||
    Math.floor(Date.now() / 1000) + Number(session.expires_in || 3600)

  saveSession(config, {
    access_token: state.accessToken,
    refresh_token: state.refreshToken,
    expires_at: state.expiresAt,
  })
}

function waitForOAuthCode(port, authUrl) {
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
        reject(new Error('OAuth callback did not include code'))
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
        reject(new Error('Timed out waiting for Google OAuth callback'))
      },
      5 * 60 * 1000
    )

    function cleanup() {
      clearTimeout(timeout)
      server.close()
    }

    server.once('error', reject)
    server.listen(port, 'localhost', () => {
      console.log(`[airjelly-dev] Opening Google login in your browser...`)
      openExternal(authUrl)
    })
  })
}

function randomBase64Url(bytes) {
  return randomBytes(bytes).toString('base64url')
}

function sha256Base64Url(value) {
  return createHash('sha256').update(value).digest('base64url')
}

function openExternal(url) {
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

function assertSupabaseConfig(config) {
  if (!config.supabaseUrl || !config.supabaseAnonKey) {
    throw new Error(
      'Missing Supabase config. Set AIRJELLY_SUPABASE_URL and AIRJELLY_SUPABASE_ANON_KEY, or keep /Users/mac/Airjelly/.env available.'
    )
  }
}

function buildGatewayUrl(config, localUrl) {
  const localPath = localUrl.pathname.replace(/^\/v1\/?/, '')
  const upstreamPath = localPath || ''
  const target = new URL(`${config.gatewayUrl}/proxy/${config.provider}/${upstreamPath}`)
  target.search = localUrl.search
  return target
}

function buildSignedHeaders(config, method, targetUrl, incomingHeaders, token) {
  const headers = new Headers()

  incomingHeaders.forEach((value, key) => {
    const lower = key.toLowerCase()
    if (
      lower === 'host' ||
      lower === 'connection' ||
      lower === 'content-length' ||
      lower === 'authorization' ||
      lower.startsWith('x-airjelly-')
    ) {
      return
    }
    headers.set(key, value)
  })

  headers.set('Authorization', `Bearer ${token}`)
  headers.set('User-Agent', `AirJelly/${config.clientVersion} (${process.platform})`)

  if (config.hmacSecretKey) {
    const timestamp = Math.floor(Date.now() / 1000).toString()
    const nonce = randomUUID()
    const pathname = targetUrl.pathname
    const payload = `${timestamp}${nonce}${method.toUpperCase()}${pathname}`
    const signature = createHmac('sha256', config.hmacSecretKey).update(payload).digest('hex')

    headers.set('X-AirJelly-Timestamp', timestamp)
    headers.set('X-AirJelly-Nonce', nonce)
    headers.set('X-AirJelly-Signature', signature)
  }

  return headers
}

async function readRequestBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return chunks.length ? Buffer.concat(chunks) : undefined
}

async function proxyRequest(config, req, res, retry = true, cachedBody) {
  const localUrl = new URL(req.url || '/', `http://127.0.0.1:${config.port}`)
  const targetUrl = buildGatewayUrl(config, localUrl)
  const token = await ensureAccessToken(config)
  const body = cachedBody ?? (await readRequestBody(req))
  const response = await fetch(targetUrl, {
    method: req.method,
    headers: buildSignedHeaders(
      config,
      req.method || 'GET',
      targetUrl,
      headersFromIncoming(req.headers),
      token
    ),
    body,
    // @ts-expect-error Node fetch needs duplex for streamed request bodies.
    duplex: 'half',
  })

  if (response.status === 401 && retry && state.refreshToken) {
    state.accessToken = ''
    await refreshSession(config)
    return proxyRequest(config, req, res, false, body)
  }

  if (await maybeSendSignatureHelp(config, response, res)) {
    return
  }

  res.writeHead(response.status, Object.fromEntries(filterResponseHeaders(response.headers)))
  if (!response.body) {
    res.end()
    return
  }

  const reader = response.body.getReader()
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    res.write(Buffer.from(value))
  }
  res.end()
}

async function maybeSendSignatureHelp(config, response, res) {
  if (response.status !== 403 || config.hmacSecretKey) {
    return false
  }

  const text = (await response.clone().text()).trim()
  let code = ''
  try {
    code = JSON.parse(text).code || ''
  } catch {
    code = ''
  }

  if (code !== 'FORBIDDEN') {
    return false
  }

  sendJson(res, 403, {
    error:
      'AirJelly Gateway rejected the request before auth/proxy routing. The deployed Gateway most likely requires app signatures, but this dev bridge could not load a signing key.',
    code: 'AIRJELLY_SIGNATURE_REQUIRED',
    hint: 'Keep /Users/mac/Airjelly/src/main/utils/gatewaySign.ts available, or set AIRJELLY_HMAC_SECRET_HEX to the same hex GATEWAY_HMAC_SECRET used by the AirJelly Gateway deployment, then restart this bridge.',
  })
  return true
}

function headersFromIncoming(incomingHeaders) {
  const headers = new Headers()
  for (const [key, value] of Object.entries(incomingHeaders)) {
    if (Array.isArray(value)) {
      value.forEach((item) => headers.append(key, item))
    } else if (typeof value === 'string') {
      headers.set(key, value)
    }
  }
  return headers
}

function filterResponseHeaders(headers) {
  const result = new Headers()
  headers.forEach((value, key) => {
    const lower = key.toLowerCase()
    if (
      lower === 'connection' ||
      lower === 'transfer-encoding' ||
      lower === 'content-encoding' ||
      lower === 'content-length'
    ) {
      return
    }
    result.set(key, value)
  })
  return result
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(payload))
}

function sendModels(res) {
  sendJson(res, 200, {
    object: 'list',
    data: STATIC_MODELS.map((id) => ({
      id,
      object: 'model',
      created: 0,
      owned_by: 'airjelly-dev',
    })),
  })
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

async function main() {
  const config = getConfig()

  if (process.argv.includes('--login')) {
    await loginWithGoogle(config)
    console.log('[airjelly-dev] Login cached.')
    return
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://127.0.0.1:${config.port}`)

      if (url.pathname === '/health') {
        sendJson(res, 200, {
          ok: true,
          gatewayUrl: config.gatewayUrl,
          provider: config.provider,
          hasGatewaySignature: !!config.hmacSecretKey,
          gatewaySignatureSource: config.hmacSecretKey
            ? config.hmacSecretSource === 'env'
              ? 'env'
              : config.hmacSecretSource === 'embedded'
                ? 'embedded'
                : 'airjelly-client'
            : '',
          hasCachedToken: isAccessTokenFresh(),
        })
        return
      }

      if (req.method === 'GET' && (url.pathname === '/v1/key' || url.pathname === '/key')) {
        await proxyRequest(config, req, res)
        return
      }

      if (req.method === 'GET' && (url.pathname === '/v1/models' || url.pathname === '/models')) {
        sendModels(res)
        return
      }

      if (url.pathname.startsWith('/v1/')) {
        await proxyRequest(config, req, res)
        return
      }

      sendJson(res, 404, { error: 'Not found' })
    } catch (error) {
      sendJson(res, 500, {
        error: error instanceof Error ? error.message : String(error),
      })
    }
  })

  server.listen(config.port, '127.0.0.1', async () => {
    console.log(`[airjelly-dev] OpenAI-compatible baseURL: http://127.0.0.1:${config.port}/v1`)
    console.log(`[airjelly-dev] Forwarding to: ${config.gatewayUrl}/proxy/${config.provider}`)
    console.log(
      `[airjelly-dev] Gateway signature: ${
        config.hmacSecretKey
          ? config.hmacSecretSource === 'env'
            ? 'env'
            : config.hmacSecretSource === 'embedded'
              ? 'embedded AirJelly signing key'
              : 'AirJelly client source'
          : 'not configured'
      }`
    )

    if (env.AIRJELLY_LOGIN_ON_START === '1') {
      try {
        await ensureAccessToken(config)
        console.log('[airjelly-dev] AirJelly auth ready.')
      } catch (error) {
        console.error(
          '[airjelly-dev] Auth is not ready:',
          error instanceof Error ? error.message : error
        )
      }
    }
  })
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
