import type { CloudMarket } from '@velaros-ai/host-runtime/CloudRouting'
import type {
  CloudAccountSnapshot,
  CloudPasswordSession,
  CloudSignedOfflineAccountLease,
} from '@velaros/ipc'

import type { HttpClientApi } from '../../infrastructure/HttpClient'

/** 绑定签发时的登录代次；退出后不能由下一次登录恢复。 */
export interface SessionLease {
  assertCurrent(): void
}

/** 登录状态同步变化，资源回收可以异步完成。 */
export type SessionAccessListener = (
  authenticated: boolean,
  revision: number
) => void | Promise<void>

/** 本机 Hook 入口在未登录时也能返回登录提示。 */
export interface AccountIngress {
  start(): Promise<unknown>
  revokeAuthenticatedConnections(): void
  stop(): Promise<void>
}

/** 宿主启动时确定的官网与路由配置；实际账户事实源由已验签路由持有。 */
export interface CloudDeployment {
  readonly websiteOrigin: string
  readonly cloudBaseUrl: string
  readonly overrideBaseUrl?: string
  readonly market: CloudMarket | 'auto'
}

export interface CloudOfflineRuntimeCache {
  readonly snapshot: CloudAccountSnapshot
  readonly offlineLease: CloudSignedOfflineAccountLease
  readonly consumedActiveSeconds: number
  readonly trustedLeaseKey: {
    readonly keyId: string
    readonly publicKeySpki: string
  }
  readonly cachedAt: string
  readonly endpoint: string
}

export interface CloudAccountLocalState {
  readonly schemaVersion: 3
  readonly deviceId: string
  readonly offlineRuntime: Nullable<CloudOfflineRuntimeCache>
  readonly analyticsId?: string
  readonly productAnalyticsLastAttemptAt: Nullable<string>
}

export interface CloudAccountSessionLease {
  readonly session: CloudPasswordSession
  readonly revision: number
}

export interface RevisionBoundRequest<T> {
  readonly revision: number
  readonly promise: Promise<T>
}

export interface AuthorizedJsonOptions {
  readonly method?: 'GET' | 'POST' | 'PATCH'
  readonly headers?: Record<string, string>
  readonly body?: unknown
}

export interface DesktopProductAnalyticsMetadata {
  readonly appVersion: string
  readonly platform: 'darwin' | 'win32' | 'linux' | 'other'
  readonly arch: string
}

export type CloudAccountHttpClient = Pick<HttpClientApi, 'postJson' | 'requestJson'>

export type CloudAccountSessionInvalidatedReason = 'session-replaced' | 'device-revoked'

type CloudAccountSessionInvalidatedEvent = {
  readonly reason: CloudAccountSessionInvalidatedReason
}

export type CloudAccountSessionInvalidatedListener = (
  event: CloudAccountSessionInvalidatedEvent
) => void
