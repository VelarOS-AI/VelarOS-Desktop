import {
  isArray,
  isBoolean,
  isPlainObject,
  isString,
  stableStringify,
} from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { VelarOSWebsiteOrigins } from '@shared/VelarOSOfficialWebsite'

import { normalizeWebsiteOrigin as normalizeSafeWebsiteOrigin } from '../../utils/network'
import type {
  CloudDeployment,
  CloudOrigin,
  CloudRoutingManifestPayload,
  SignedCloudRoutingManifest,
} from '../types/AccountTypes'

/** 部署入口与签名路由使用相同地址规则；显式 Cloud 覆盖独立于内置回落地址。 */
export function readCloudDeployment(
  variables: Readonly<Record<string, string | undefined>>
): CloudDeployment {
  const market = variables.VELAROS_MARKET ?? 'auto'
  if (market !== 'auto' && market !== 'cn' && market !== 'global') {
    throw new AppError('VALIDATION', 'VELAROS_MARKET must be auto, cn or global.')
  }
  const override = variables.VELAROS_CLOUD_URL?.trim()
  const overrideBaseUrl = override ? normalizeBaseUrl(override) : undefined
  return {
    market,
    websiteOrigin: normalizeWebsiteOrigin(
      variables.VELAROS_WEBSITE_URL?.trim() || VelarOSWebsiteOrigins.cn
    ),
    cloudBaseUrl: overrideBaseUrl ?? 'https://8.152.209.233/api',
    overrideBaseUrl,
  }
}

/** 路由签名只排除清单声明的签名字段，排序由 Core 提供。 */
export function canonicalizeCloudRoutingManifest(manifest: CloudRoutingManifestPayload): string {
  return stableStringify(manifest, { omitKeys: ['attestation'], rejectCircular: true })
}

/** 校验 Cloud API 源站，统一去掉末尾斜杠。 */
export function normalizeBaseUrl(value: string): string {
  const normalized = value.trim().replace(/\/$/u, '')
  let url: URL
  try {
    url = new URL(normalized)
  } catch (error) {
    throw new AppError('SECURITY', 'Cloud 路由包含无效地址。', error)
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname.replace(/\/$/u, '') !== '/api'
  ) {
    throw new AppError('SECURITY', 'Cloud 路由只允许 HTTPS 或本机测试地址。')
  }
  return normalized
}

/** 路由清单只允许安全官网 origin。 */
export function normalizeWebsiteOrigin(value: string): string {
  return normalizeSafeWebsiteOrigin(
    value,
    'SECURITY',
    'Cloud 路由包含无效官网地址。',
    'Cloud 路由包含无效官网地址。'
  )
}

/** 清单顶层结构守卫（源站条目由 isCloudOriginShape 逐条校验，与类型同居单源）。 */
function isSignedCloudRoutingManifestShape(value: unknown): value is SignedCloudRoutingManifest {
  if (!isPlainObject(value)) return false
  return (
    value.schemaVersion === 1 &&
    Number.isSafeInteger(value.revision) &&
    (value.market === 'cn' || value.market === 'global') &&
    isString(value.issuedAt) &&
    isString(value.expiresAt) &&
    isArray(value.cloudOrigins) &&
    isPlainObject(value.attestation) &&
    value.attestation.algorithm === 'ed25519' &&
    isString(value.attestation.keyId) &&
    isString(value.attestation.signature)
  )
}

/** 校验每个源站的身份、优先级和账户数据源。 */
function isCloudOriginShape(origin: unknown): origin is CloudOrigin {
  return (
    isPlainObject(origin) &&
    isString(origin.id) &&
    isString(origin.baseUrl) &&
    Number.isSafeInteger(origin.priority) &&
    isBoolean(origin.enabled) &&
    isString(origin.dataSourceId)
  )
}

/** 解析来自磁盘或网络的不可信路由清单。 */
export function parseManifest(value: unknown): SignedCloudRoutingManifest {
  if (!isSignedCloudRoutingManifestShape(value)) {
    throw new AppError('SECURITY', 'Cloud 路由清单格式无效。')
  }
  for (const origin of value.cloudOrigins) {
    if (!isCloudOriginShape(origin)) {
      throw new AppError('SECURITY', 'Cloud 路由源站格式无效。')
    }
  }
  return value
}
