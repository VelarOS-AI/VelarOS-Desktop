import { IpcChannel } from '@velaros/ipc'
import { Notification, session, shell } from 'electron'

import { BrowserWebviewPartitions } from '@shared/browser/browserWebviewPartition'

import { typedIpc } from '../../adapters/ipc/IpcTransport'
import {
  resolveTrustedRendererIpcOrigins,
  shouldAdmitRendererIpcPermission,
} from '../../adapters/ipc/rendererPolicy'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import {
  DesktopPermissionService,
  type DesktopPermissionServiceApi,
} from '../../application/services/DesktopPermissionService'
import {
  SessionPermissionService,
  type SessionPermissionServiceApi,
} from '../../application/services/SessionPermissionService'
import {
  ProductAnalyticsConsent,
  type ProductAnalyticsConsentApi,
  type ProductAnalyticsConsentOptions,
} from '../../application/state/ProductAnalyticsConsent'
import { createProductAnalyticsMetrics } from '../../application/state/ProductAnalyticsMetrics'

/** 聊天采样和账号上报共用一份进程内统计。 */
export const productAnalyticsMetrics = createProductAnalyticsMetrics()

/** 配置写回合并最新快照并通知窗口；同步策略与生命周期由 analytics 服务持有。 */
export function assembleProductAnalyticsConsent(
  config: ConfigServiceApi,
  cloud: Pick<ProductAnalyticsConsentOptions, 'recordConsent' | 'flushAnalytics'>
): ProductAnalyticsConsentApi {
  return new ProductAnalyticsConsent({
    ...cloud,
    readState: () => config.systemConfig.advancedRuntime,
    updateState: (patch) => {
      const current = config.systemConfig
      config.systemConfig = {
        ...current,
        advancedRuntime: { ...current.advancedRuntime, ...patch },
      }
      typedIpc.renderer.broadcast(IpcChannel.Config_ChangedExternally, { key: 'system' })
    },
    subscribe: (listener) => config.onSystemConfigChanged(() => listener()),
  })
}

/** 系统权限服务只借用 Electron 原生设施和当前通知配置。 */
export function assemblePermissions(config: ConfigServiceApi): DesktopPermissionServiceApi {
  return new DesktopPermissionService({
    platform: process.platform,
    isNotificationSupported: () => Notification.isSupported(),
    getNotificationPermissionStatus: () =>
      config.systemConfig.advancedRuntime.systemNotificationsPermissionStatus,
    openExternal: (url) => shell.openExternal(url),
  })
}

/** 可信 renderer 来源由宿主决定；浏览器运行时按 session 借用同一权限服务。 */
export function assembleSessionPermissions(): SessionPermissionServiceApi {
  const trustedOrigins = resolveTrustedRendererIpcOrigins(process.env)
  return new SessionPermissionService({
    admitRendererPermission: (input) => shouldAdmitRendererIpcPermission(input, { trustedOrigins }),
  })
}

/** app ready 后、窗口创建前，给默认会话和登记的 webview 分区装齐权限基线。 */
export function installSessionPermissions(
  permissions: SessionPermissionServiceApi
): readonly string[] {
  permissions.installRendererSession(session.defaultSession)
  for (const partition of BrowserWebviewPartitions) {
    permissions.installBrowserSession(session.fromPartition(partition))
  }
  return BrowserWebviewPartitions
}
