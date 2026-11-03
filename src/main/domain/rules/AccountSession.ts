import type { CloudManagedModelProviderId, CloudWebsitePageTarget } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import { normalizeWebsiteOrigin as normalizeSafeWebsiteOrigin } from '../../utils/network'

/** Cloud 会话的时间阈值、封闭路由与错误分类。 */
export const RefreshBeforeExpiryMs = 60_000

export const GoogleSignInWaitMaxMs = 3 * 60_000

export const PublicModelCostCatalogCacheMs = 15 * 60_000

export const DesktopDeviceIdHeader = 'X-VelarOS-Device-Id'

export const ProductAnalyticsUploadIntervalMs = 15 * 60_000

export const MaximumProductAnalyticsSampleSeconds = 1_800

export const FirstProductAnalyticsReportSeconds = 1_800

export const WebsitePagePaths: Readonly<Record<CloudWebsitePageTarget, string>> = {
  register: '/register',
  'privacy-product-improvement': '/privacy#product-improvement-data',
}

export function isTrustedReleaseRedirect(value: string): boolean {
  try {
    const url = new URL(value)
    const host = url.hostname.toLowerCase()
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      (!url.port || url.port === '443') &&
      (host === 'github.com' ||
        host.endsWith('.github.com') ||
        host === 'githubusercontent.com' ||
        host.endsWith('.githubusercontent.com'))
    )
  } catch {
    // arch-guard:silent-catch-ok URL 解析失败即非可信 GitHub 源，按 false 拒绝是判定本身
    return false
  }
}

export function isSessionAuthenticationError(error: unknown): error is AppError {
  return (
    error instanceof AppError &&
    (error.code === 'AUTH' || error.code === 'SESSION_REPLACED' || error.code === 'DEVICE_REVOKED')
  )
}

export function managedModelEndpointPath(providerId: CloudManagedModelProviderId): string {
  return providerId === 'velar-dev' ? '/v1/velar-dev' : '/v1/model'
}

export function requireTrustedGoogleUrl(value: string): void {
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

export function normalizeWebsiteOrigin(value: string): string {
  return normalizeSafeWebsiteOrigin(
    value,
    'INVARIANT',
    'VelarOS 官网地址配置无效。',
    'VelarOS 官网地址必须是安全的 origin。'
  )
}

export function isOfflineFallbackError(error: unknown): boolean {
  return (
    error instanceof AppError &&
    (error.code === 'NETWORK' || error.code === 'TIMEOUT' || error.code === 'UNAVAILABLE')
  )
}
