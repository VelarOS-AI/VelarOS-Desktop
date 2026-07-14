import { createHash, createPublicKey, verify } from 'node:crypto'

import { app } from 'electron'

import { AppError } from '@velaros/core/error'

import {
  env,
  readVelarOSDeploymentConfiguration,
  type VelarOSDeploymentConfiguration,
} from '../EnvSchema'
import { DesktopRoutingManifestStore } from '../storage/account/DesktopRoutingManifestStore'

type DesktopRoutingMarket = 'cn' | 'global'

interface DesktopRoutingOrigin {
  id: string
  baseUrl: string
  priority: number
  enabled: boolean
  dataSourceId: string
}

interface DesktopRoutingManifest {
  schemaVersion: 1
  revision: number
  market: DesktopRoutingMarket
  cloudOrigins: DesktopRoutingOrigin[]
  websiteBaseUrl?: string
  issuedAt: string
  expiresAt: string
  attestation: {
    algorithm: 'ed25519'
    keyId: string
    signature: string
  }
}

const RoutingPublicKeySpki = 'MCowBQYDK2VwAyEAvv9nJ//GTP8YW+E5A35KZ9RMN1fJigmja7wcCc3gUks='
const RoutingFetchTimeoutMs = 8_000
const ClockSkewToleranceMs = 5 * 60_000
const log = Log.tag('desktop-routing')
const routingManifestStore = new DesktopRoutingManifestStore()
const MinimumRoutingRevision: Record<DesktopRoutingMarket, number> = { cn: 2, global: 2 }
const RoutingBootstrapOrigins: Record<DesktopRoutingMarket, readonly string[]> = {
  cn: ['https://8.152.209.233', 'https://global.velaros.cn'],
  global: ['https://global.velaros.cn', 'https://8.152.209.233'],
}
const StaticDeploymentFallbacks: Record<DesktopRoutingMarket, VelarOSDeploymentConfiguration> = {
  cn: {
    websiteOrigin: 'https://8.152.209.233',
    cloudBaseUrl: 'https://8.152.209.233/api',
    supportEmail: 'support@velaros.cn',
    dataSourceId: 'c5dadce4-ea62-48c9-aac7-5b73dfaa0fe4',
    routingMarket: 'cn',
  },
  global: {
    websiteOrigin: 'https://global.velaros.cn',
    cloudBaseUrl: 'https://8.152.209.233/api',
    supportEmail: 'support@velaros.cn',
    dataSourceId: 'c5dadce4-ea62-48c9-aac7-5b73dfaa0fe4',
    routingMarket: 'global',
  },
}

function canonicalValue(value: unknown): unknown {
  if (isArray(value)) return value.map(canonicalValue)
  if (!isRecord(value)) return value
  return Object.fromEntries(
    Object.keys(value)
      .filter((key) => key !== 'attestation' && !isUndefined(value[key]))
      .sort()
      .map((key) => [key, canonicalValue(value[key])])
  )
}

function routingKeyId(): string {
  return `routing-${createHash('sha256')
    .update(RoutingPublicKeySpki, 'utf8')
    .digest('base64url')
    .slice(0, 16)}`
}

function normalizeHttpsUrl(value: string, api: boolean): string {
  const url = new URL(value)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (api && url.pathname.replace(/\/$/u, '') !== '/api') ||
    (!api && url.pathname !== '/')
  ) {
    throw new AppError('SECURITY', 'Desktop 路由清单包含无效地址。')
  }
  return api ? `${url.origin}${url.pathname.replace(/\/$/u, '')}` : url.origin
}

function parseAndVerifyManifest(
  value: unknown,
  expectedMarket: DesktopRoutingMarket,
  now = new Date()
): DesktopRoutingManifest {
  if (!isRecord(value) || !isArray(value.cloudOrigins) || !isRecord(value.attestation)) {
    throw new AppError('SECURITY', 'Desktop 路由清单格式无效。')
  }
  const manifest = value as unknown as DesktopRoutingManifest
  if (
    manifest.schemaVersion !== 1 ||
    !Number.isSafeInteger(manifest.revision) ||
    manifest.revision < MinimumRoutingRevision[expectedMarket] ||
    manifest.market !== expectedMarket ||
    manifest.cloudOrigins.isEmpty ||
    !isString(manifest.issuedAt) ||
    !isString(manifest.expiresAt) ||
    manifest.attestation.algorithm !== 'ed25519' ||
    manifest.attestation.keyId !== routingKeyId() ||
    !isString(manifest.attestation.signature)
  ) {
    throw new AppError('SECURITY', 'Desktop 路由清单格式无效。')
  }
  const issuedAt = Date.parse(manifest.issuedAt)
  const expiresAt = Date.parse(manifest.expiresAt)
  if (
    !Number.isFinite(issuedAt) ||
    !Number.isFinite(expiresAt) ||
    issuedAt > now.getTime() + ClockSkewToleranceMs ||
    expiresAt <= now.getTime()
  ) {
    throw new AppError('SECURITY', 'Desktop 路由清单已过期或时间无效。')
  }
  const publicKey = createPublicKey({
    key: Buffer.from(RoutingPublicKeySpki, 'base64'),
    format: 'der',
    type: 'spki',
  })
  if (
    publicKey.asymmetricKeyType !== 'ed25519' ||
    !verify(
      null,
      Buffer.from(JSON.stringify(canonicalValue(manifest)), 'utf8'),
      publicKey,
      Buffer.from(manifest.attestation.signature, 'base64url')
    )
  ) {
    throw new AppError('SECURITY', 'Desktop 路由清单签名校验失败。')
  }
  const origins = manifest.cloudOrigins.map((origin) => {
    if (
      !isRecord(origin) ||
      !isString(origin.id) ||
      !origin.id ||
      !isString(origin.baseUrl) ||
      !Number.isSafeInteger(origin.priority) ||
      !isBoolean(origin.enabled) ||
      !isString(origin.dataSourceId) ||
      !origin.dataSourceId
    ) {
      throw new AppError('SECURITY', 'Desktop 路由节点格式无效。')
    }
    return {
      id: origin.id,
      baseUrl: normalizeHttpsUrl(origin.baseUrl, true),
      priority: origin.priority,
      enabled: origin.enabled,
      dataSourceId: origin.dataSourceId,
    }
  })
  const ids = new Set(origins.map((origin) => origin.id))
  const enabledDataSources = new Set(
    origins.filter((origin) => origin.enabled).map((origin) => origin.dataSourceId)
  )
  if (ids.size !== origins.length || enabledDataSources.size !== 1) {
    throw new AppError('SECURITY', 'Desktop 路由节点不满足唯一性或账户事实源约束。')
  }
  return {
    ...manifest,
    cloudOrigins: origins,
    ...(manifest.websiteBaseUrl
      ? { websiteBaseUrl: normalizeHttpsUrl(manifest.websiteBaseUrl, false) }
      : {}),
  }
}

function selectedMarket(): DesktopRoutingMarket {
  if (env.VELAROS_MARKET !== 'auto') return env.VELAROS_MARKET
  return app.getLocaleCountryCode().toUpperCase() === 'CN' ? 'cn' : 'global'
}

async function readCachedManifest(market: DesktopRoutingMarket): Promise<DesktopRoutingManifest> {
  return parseAndVerifyManifest(await routingManifestStore.load(market), market)
}

async function fetchManifest(
  websiteOrigin: string,
  market: DesktopRoutingMarket
): Promise<DesktopRoutingManifest> {
  const response = await fetch(`${websiteOrigin}/velaros-desktop-routing.${market}.json`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(RoutingFetchTimeoutMs),
  })
  if (!response.ok) {
    throw new AppError('NETWORK', `Desktop 路由清单请求失败：${response.status}`)
  }
  return parseAndVerifyManifest((await response.json()) as unknown, market)
}

async function fetchManifestFromBootstrapOrigins(
  market: DesktopRoutingMarket
): Promise<DesktopRoutingManifest> {
  let lastError: unknown
  for (const origin of RoutingBootstrapOrigins[market]) {
    try {
      return await fetchManifest(origin, market)
    } catch (error) {
      lastError = error
      log.warn('Desktop 路由清单发布点不可用，尝试下一个发布点', { origin, error })
    }
  }
  throw new AppError('NETWORK', '所有 Desktop 路由清单发布点均不可用。', lastError)
}

export async function resolveVelarOSDeploymentConfiguration(): Promise<VelarOSDeploymentConfiguration> {
  const fallback = readVelarOSDeploymentConfiguration()
  if (process.env.VELAROS_WEBSITE_URL?.trim() || process.env.VELAROS_CLOUD_URL?.trim())
    return fallback
  const market = selectedMarket()
  let manifest: DesktopRoutingManifest
  try {
    manifest = await fetchManifestFromBootstrapOrigins(market)
    await routingManifestStore.save(market, manifest)
  } catch (onlineError) {
    try {
      manifest = await readCachedManifest(market)
      log.warn('在线路由清单不可用，使用已验签缓存', onlineError)
    } catch (cachedError) {
      log.warn('没有可用的签名路由清单，使用内置安全回退', { onlineError, cachedError })
      return StaticDeploymentFallbacks[market]
    }
  }
  const selected = manifest.cloudOrigins
    .filter((origin) => origin.enabled)
    .sort((left, right) => right.priority - left.priority)[0]
  if (!selected) return fallback
  const websiteOrigin = manifest.websiteBaseUrl ?? fallback.websiteOrigin
  return {
    websiteOrigin,
    cloudBaseUrl: selected.baseUrl,
    supportEmail: `support@${new URL(websiteOrigin).hostname.replace(/^(?:global|www)\./u, '')}`,
    dataSourceId: selected.dataSourceId,
    routingMarket: market,
  }
}
