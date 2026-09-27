import type {
  CloudAccountSnapshot,
  CloudPasswordSession,
  CloudSignedOfflineAccountLease,
} from '@velaros/ipc'

import type { HttpClientApi } from '../../infrastructure/network/HttpClient'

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

export type CloudMarket = 'cn' | 'global'

/** 宿主启动时确定的官网与路由配置；实际账户事实源由已验签路由持有。 */
export interface CloudDeployment {
  readonly websiteOrigin: string
  readonly cloudBaseUrl: string
  readonly overrideBaseUrl?: string
  readonly market: CloudMarket | 'auto'
}

export interface CloudOrigin {
  readonly id: string
  readonly baseUrl: string
  readonly priority: number
  readonly enabled: boolean
  readonly dataSourceId: string
}

export interface CloudRoutingManifestPayload {
  readonly schemaVersion: 1
  readonly revision: number
  readonly market: CloudMarket
  readonly issuedAt: string
  readonly expiresAt: string
  readonly cloudOrigins: readonly CloudOrigin[]
  readonly websiteBaseUrl?: string
}

export interface SignedCloudRoutingManifest extends CloudRoutingManifestPayload {
  readonly attestation: {
    readonly algorithm: 'ed25519'
    readonly keyId: string
    readonly signature: string
  }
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
  readonly session: Nullable<CloudPasswordSession>
  readonly offlineRuntime: Nullable<CloudOfflineRuntimeCache>
  readonly productAnalyticsLastAttemptAt: Nullable<string>
}

export interface SharedCloudAccountRegistry {
  readonly schemaVersion: 1
  readonly deviceId: string
  readonly sessions: Readonly<Record<string, CloudPasswordSession>>
  readonly productBindings: Readonly<Record<string, Nullable<string>>>
  readonly lastUsedAccountId: Nullable<string>
  readonly updatedAt: string
}

export interface CloudAccountSessionLease {
  readonly session: CloudPasswordSession
  readonly revision: number
}

export interface RevisionBoundRequest<T> {
  readonly revision: number
  readonly promise: Promise<T>
}

export interface AuthorizedJsonOptions<T> {
  readonly method?: 'GET' | 'POST' | 'PATCH'
  readonly headers?: Record<string, string>
  readonly body?: unknown
  readonly onSuccess?: (value: T) => void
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
